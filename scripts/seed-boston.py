"""Populate the local ComaBem Docker database with Boston QA listings and images."""

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from hashlib import sha256
import io
import json
from pathlib import Path
import subprocess
import tempfile
from urllib.request import Request, urlopen
from uuid import NAMESPACE_URL, uuid5

CITY = 102507000
FIXTURES = Path(__file__).with_name('boston-fixtures.json')
QA_CREDENTIALS = json.loads((FIXTURES.parent.parent / 'src' / 'boston-qa-credentials.json').read_text(encoding='utf-8'))
QA_ACCOUNTS = {
    'organizer': ('Boston QA Organizer', 'admin', 0),
    'vendor': ('Boston QA Exhibitor', 'vendor', 1),
    'visitor-0': ('Boston QA Visitor 0', 'consumer', 2),
}


def fixture_id(key):
    return str(uuid5(NAMESPACE_URL, 'comabem:qa:boston:' + key))


def sql_value(value):
    if value is None:
        return 'null'
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, list):
        return 'array[' + ','.join(map(sql_value, value)) + ']' if value else "'{}'"
    return "'" + str(value).replace("'", "''") + "'"


def insert(table, **columns):
    fields = ', '.join(columns)
    values = ', '.join(map(sql_value, columns.values()))
    return f'insert into {table} ({fields}) values ({values}) on conflict do nothing;'


def append_account(lines, key, name, role, index, *, enable_qa_login):
    uid = fixture_id(f'account/{key}')
    fixture_email = key + '@boston.comabem.example'
    local_email = QA_CREDENTIALS['emails'].get(key) if enable_qa_login else None
    verified_at = '2026-12-03T12:00:00Z'
    lines.append(insert('auth.users', id=uid, instance_id='00000000-0000-0000-0000-000000000000',
                        aud='authenticated', role='authenticated', email=local_email or fixture_email,
                        email_confirmed_at=verified_at, raw_app_meta_data='{"provider":"email","providers":["email"]}',
                        raw_user_meta_data='{}', confirmation_token='', recovery_token='', email_change='',
                        email_change_token_new='', email_change_token_current='', reauthentication_token='',
                        created_at=verified_at, updated_at=verified_at))
    if local_email:
        lines.append(f"""update auth.users set
            email={sql_value(local_email)}, email_confirmed_at=coalesce(email_confirmed_at, now()),
            encrypted_password=extensions.crypt({sql_value(QA_CREDENTIALS['password'])}, extensions.gen_salt('bf')),
            created_at=coalesce(created_at, now()), updated_at=now(),
            email_change_token_new=coalesce(email_change_token_new, ''),
            email_change_token_current=coalesce(email_change_token_current, ''),
            reauthentication_token=coalesce(reauthentication_token, '')
            where id={sql_value(uid)} and email in ({sql_value(fixture_email)}, {sql_value(local_email)});""")
    lines.append(insert('circuito.account_roles', account_id=uid, role=role, name=name,
                        phone=f'161755501{index:02d}', city_id=CITY))
    return uid


def photo(url):
    cache = Path(tempfile.gettempdir(), 'comabem-boston-photos')
    cache.mkdir(exist_ok=True)
    path = cache / (sha256(url.encode()).hexdigest() + '.jpg')
    if not path.exists():
        from PIL import Image, ImageOps

        request = Request(url, headers={'User-Agent': 'ComaBemLocalQA/1.0'})
        try:
            with urlopen(request, timeout=30) as response:
                content = response.read(16 * 1024 * 1024 + 1)
            if len(content) > 16 * 1024 * 1024:
                raise ValueError('Image exceeds the download limit')
            with Image.open(io.BytesIO(content)) as source:
                image = ImageOps.exif_transpose(source).convert('RGBA')
                if min(image.size) < 120:
                    raise ValueError('Source is too small to use in a listing')
                image.thumbnail((600, 600), Image.Resampling.LANCZOS)
                white = Image.new('RGB', image.size, 'white')
                white.paste(image, mask=image.getchannel('A'))
                white.save(path, format='JPEG', quality=81, optimize=True)
        except Exception as error:
            raise RuntimeError(f'Could not prepare photo {url}: {error}') from error
    return base64.b64encode(path.read_bytes()).decode('ascii')


def seed_statements(data, pictures, start, *, enable_qa_login=True):
    visits = {row['key']: row for row in data['vendors']}
    lines = ['begin;']

    def account(key, name, role, index):
        return append_account(lines, key, name, role, index, enable_qa_login=enable_qa_login)

    qa_accounts = {key: account(key, *details) for key, details in QA_ACCOUNTS.items()}
    organizer = qa_accounts['organizer']
    test_vendor = qa_accounts['vendor']
    reviewers = [qa_accounts['visitor-0'], account('visitor-1', 'Boston QA Visitor 1', 'consumer', 3),
                 account('visitor-2', 'Boston QA Visitor 2', 'consumer', 4)]

    def images(row):
        return [pictures[url] for url in row['photos']]

    for index, row in enumerate(data['vendors']):
        key = row['key']
        vendor_id = fixture_id(f'vendor/{key}')
        vendor_owner = test_vendor if index < 5 else account(f'vendor-{key}', 'Boston QA Fixture', 'vendor', index + 6)
        vendor_photos = images(row)
        lines.append(insert('circuito.vendors', id=vendor_id, owner_id=vendor_owner, owner_name='Boston QA fixture',
                            name=row['name'], description=f"{row['description']}\n\nPerfil de teste. Fonte: {row['source']}",
                            category=row['categories'][0], categories=row['categories'], city_id=CITY,
                            phone=f'161755501{index + 50:02d}', published=True,
                            avatar=vendor_photos[0], hero_photos=vendor_photos, photos=vendor_photos,
                            product_descriptions=[row['product']] * len(vendor_photos),
                            available_from=start + timedelta(days=19) if index in {6, 13} else None,
                            available_until=start + timedelta(days=13) if index in {4, 11} else None))
        for sample, reviewer in enumerate(reviewers[:index % 4]):
            lines.append(insert('circuito.vendor_ratings', target=vendor_id, reviewer=reviewer,
                                stars=1 + (index * 3 + sample * 2) % 5))

    for index, row in enumerate(data['markets']):
        key = row['key']
        market_id = fixture_id(f'market/{key}')
        market_photos = images(row)
        photo_credit = f"\nFoto: {row['photoCredit']}. {row['photoSource']} https://creativecommons.org/licenses/by-sa/4.0/" if row.get('photoCredit') else ''
        description = (
            f"{row['description']}\n\n{row['season']}\n"
            f"Fonte: {row['source']}{photo_credit}\n\n"
            "Dados de teste. As datas, as taxas, as avaliações e as listas de presença no ComaBem são simulações."
        )
        lines.append(insert('circuito.markets', id=market_id, owner_id=organizer, name=row['name'],
                            description=description, category=row['categories'][0], categories=row['categories'],
                            city_id=CITY, address=row['address'], lat=row['lat'], lng=row['lng'],
                            phone=f'161755501{index + 90:02d}', published=True,
                            avatar=market_photos[0], hero_photos=market_photos, photos=market_photos))
        for sample, reviewer in enumerate(reviewers[:(index + 1) % 4]):
            lines.append(insert('circuito.market_ratings', target=market_id, reviewer=reviewer,
                                stars=1 + (index + sample * 3) % 5))

        event_days = [start + timedelta(days=value) for value in (index, index + 14, index + 28, -7 - index)]
        event_ids = [fixture_id(f'date/{key}/{slot}') for slot in range(len(event_days))]
        if key == 'copley':
            event_days.append(start)
            event_ids.append(fixture_id(f'date/{key}/overlap'))
        for slot, (day, event_id) in enumerate(zip(event_days, event_ids)):
            lines.append(insert('circuito.occurrences', id=event_id, market_id=market_id, day=day, starts=row['start'],
                                ends=row['end'], canceled=slot == 2 and index % 2 == 0, generated=False))
        if index % 2 == 0:
            lines.append(insert('circuito.schedules', market_id=market_id, weekdays=[(event_days[0].weekday()+1) % 7],
                                first_day=event_days[0], last_day=event_days[2], starts=row['start'], ends=row['end']))

        def opening(label, slot=0, category='any', fee=None, frequency='na', closed=False, removed=False,
                    recurring=False, selected_slots=None):
            booking_id = fixture_id(f'opening/{key}/{slot}/{label}')
            lines.append(insert('circuito.openings', id=booking_id, occurrence_id=event_ids[slot], title=f'Teste: {label}',
                                category=category, spots=1, fee_cents=fee, fee_frequency=frequency, closed=closed,
                                removed=removed, recurring=recurring,
                                selected_dates='{' + ','.join(event_ids[number] for number in selected_slots) + '}' if selected_slots else None,
                                note='Vaga simulada para testes locais.', deadline=None))
            return booking_id

        def respond(booking_id, vendor_key, status):
            lines.append(insert('circuito.participations', id=fixture_id(f'entry/{booking_id}/{vendor_key}'),
                                opening_id=booking_id, vendor_id=fixture_id(f'vendor/{vendor_key}'), status=status,
                                note='Inscrição de teste.', decision_note=''))

        for slot in (0, 1, 3):
            lineup = row['vendors'] if slot == 0 else row['vendors'][1:] if slot == 1 else row['vendors'][:1]
            for vendor_key in lineup:
                if key == 'boston-public-market' and ((slot == 0 and vendor_key == 'beantown-pastrami-company') or
                        (slot == 1 and vendor_key in {'bon-appetit-creperie', 'boston-beer-alley'})):
                    continue
                vendor = visits[vendor_key]
                respond(opening(vendor['name'], slot, vendor['categories'][0]), vendor_key, 'confirmed')

        fee, frequency = [(None, 'na'), (0, 'na'), (4500, 'occurrence'), (12000, 'monthly')][index % 4]
        respond(opening('aguardando aprovação', fee=fee, frequency=frequency),
                'beantown-pastrami-company', 'applied')
        opening('vaga livre', category=row['categories'][0], fee=fee, frequency=frequency)
        opening('vaga fechada', closed=True)
        opening('vaga removida', closed=True, removed=True)
        respond(opening('participação cancelada', slot=2), 'bon-me', 'canceled')
        respond(opening('inscrição recusada', slot=1), 'bon-appetit-creperie', 'declined')
        respond(opening('inscrição retirada', slot=1), 'boston-beer-alley', 'withdrawn')
        opening('série recorrente' if index % 2 == 0 else 'duas datas selecionadas',
                recurring=index % 2 == 0, selected_slots=[0, 1] if index % 2 else None)
        if key == 'copley':
            opening('conflito de horários com Boston Public Market', slot=4, category='food')
    lines.append('commit;')
    return '\n'.join(lines)


def apply_local_seed(sql):
    subprocess.run(['docker', 'exec', '-i', 'supabase_db_circuito', 'psql', '-U', 'postgres',
                    '-q', '-v', 'ON_ERROR_STOP=1'], input=sql, encoding='utf-8', check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--start', type=date.fromisoformat, default=date.today() + timedelta(days=1))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--download-only', action='store_true', help='Validate and cache the source images.')
    mode.add_argument('--export-sql', type=Path, help='Export a transaction without local QA passwords.')
    mode.add_argument('--accounts-only', action='store_true', help='Refresh the local QA logins and their starting roles.')
    args = parser.parse_args()
    if args.accounts_only:
        lines = ['begin;']
        for key, (name, role, index) in QA_ACCOUNTS.items():
            uid = append_account(lines, key, name, role, index, enable_qa_login=True)
            email = QA_CREDENTIALS['emails'][key]
            lines.append(f"update circuito.account_roles set role={sql_value(role)} where account_id=("
                         f"select id from auth.users where id={sql_value(uid)} and email={sql_value(email)});")
        apply_local_seed('\n'.join([*lines, 'commit;']))
        print('Refreshed the three local Boston QA logins.')
        return

    data = json.loads(FIXTURES.read_text(encoding='utf-8'))
    urls = list(dict.fromkeys(url for row in data['markets'] + data['vendors'] for url in row['photos']))
    failures = []
    pictures = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        jobs = {url: pool.submit(photo, url) for url in urls}
        for url, job in jobs.items():
            try:
                pictures[url] = job.result()
            except Exception as error:
                failures.append(str(error))
    if failures:
        raise SystemExit('\n'.join(failures))
    print(f'Validated {len(pictures)} photos.')
    if args.export_sql:
        args.export_sql.write_text(seed_statements(data, pictures, args.start, enable_qa_login=False), encoding='utf-8')
    elif not args.download_only:
        apply_local_seed(seed_statements(data, pictures, args.start))
        print(f"Seeded {len(data['markets'])} Boston markets and {len(data['vendors'])} vendors.")


if __name__ == '__main__':
    main()
