"""Prepare the Massachusetts / DF marketplace fixture set using existing QA accounts."""

import argparse
from datetime import date, timedelta
import json
from pathlib import Path
import re
import runpy
from uuid import NAMESPACE_URL, uuid5


SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parent.parent
FIXTURES = SCRIPT.with_name('marketplace-qa-fixtures.json')
MEDIA = SCRIPT.with_name('marketplace-qa-photos.json')
shared = runpy.run_path(str(SCRIPT.with_name('seed-boston.py')))
sql_value = shared['sql_value']
insert = shared['insert']
apply_local = shared['apply_local_seed']
photo = shared['photo']
local_emails = shared['QA_CREDENTIALS']['emails']


def fixture_id(key):
    return str(uuid5(NAMESPACE_URL, 'comabem:marketplace-qa:v1:' + key))


def catalogs():
    places = json.loads((ROOT / 'src/us-municipalities.json').read_text(encoding='utf-8'))['MA']
    ma = {name: (city_id, None, lat, lng, name) for city_id, name, lat, lng, _ in places}
    df_source = (ROOT / 'src/df-regions.ts').read_text(encoding='utf-8')
    df = {int(region_id): (5300108, int(region_id), float(lat), float(lng), name)
          for region_id, name, lat, lng in re.findall(r"\[(\d+), '([^']+)', (-?\d+\.\d+), (-?\d+\.\d+)\]", df_source)}
    return {'MA': ma, 'DF': df}


def sql_ids(values):
    return '(' + ','.join(sql_value(value) for value in values) + ')'


def assets(pictures, pool, index, count):
    images = pictures[pool]
    return [images[(index + offset) % len(images)] for offset in range(min(count, len(images)))]


def credit(item):
    return f"{item['creator']} · {item['license']} · {item['source']}"


def expand_local(data, pictures):
    lines = ['begin;', "select pg_advisory_xact_lock(hashtextextended('comabem:marketplace-qa:v1',0));",
             'create temp table qa_lineup_dates (id uuid primary key, region text) on commit drop;',
             'create temp table qa_gallery_vendors (id uuid primary key, region text) on commit drop;']

    for region, rows in data['vendors'].items():
        for index, (_, _, specialty, pool) in enumerate(rows):
            vid = fixture_id(f'{region}/vendor/{index}')
            lines.append(insert('qa_gallery_vendors', id=vid, region=region))
            for item, image in assets(pictures, pool, index, len(pictures[pool])):
                # Keep existing gallery positions and attach the caption only to a new image.
                caption = sql_value(specialty)
                photo_value = sql_value(image)
                attribution = sql_value(credit(item))
                lines.append(f'''
                  update circuito.vendors set
                    product_descriptions=array(select coalesce(product_descriptions[n],'')
                      from generate_subscripts(photos,1) n) || array[{caption}],
                    photos=array_append(photos,{photo_value}),
                    description=case when strpos(description,{attribution})>0 then description
                      when char_length(description)+char_length({attribution})+1<=1500
                        then description || E'\\n' || {attribution}
                      else description end
                  where id={sql_value(vid)} and not ({photo_value}=any(photos));
                ''')

    for region, rows in data['markets'].items():
        for index, _ in enumerate(rows):
            for slot in (0, 1):
                lines.append(insert('qa_lineup_dates', id=fixture_id(f'{region}/market/{index}/date/{slot}'), region=region))

    lines.append('''
      do $$
      declare target record; vendor record; spot uuid; remaining integer;
      begin
        if (select count(*) from qa_lineup_dates q join circuito.occurrences d using (id)) <> 40
          or (select count(*) from qa_gallery_vendors q join circuito.vendors v using (id)) <> 50
        then raise exception 'The local marketplace fixtures must be loaded before expanding them'; end if;

        for target in
          select d.*, q.region
          from qa_lineup_dates q join circuito.occurrences d using(id) join circuito.markets m on m.id=d.market_id
          where not d.canceled and not circuito.ended(d.day,d.ends,m.city_id)
          order by d.day,d.starts,d.id
        loop
          select greatest(0,7-count(distinct p.vendor_id)) into remaining
          from circuito.participations p join circuito.openings o on o.id=p.opening_id
          where o.occurrence_id=target.id and p.status='confirmed';
          for vendor in
            select v.id,v.name,v.category
            from circuito.vendors v join qa_gallery_vendors q on q.id=v.id and q.region=target.region
            where v.published and target.day between coalesce(v.available_from,target.day) and coalesce(v.available_until,target.day)
              and not circuito.vendor_conflicts_with_occurrence(v.id,target.id)
              and not exists (
                select 1 from circuito.participations p join circuito.openings o on o.id=p.opening_id
                join circuito.occurrences d on d.id=o.occurrence_id
                where p.vendor_id=v.id and (d.id=target.id or (d.day=target.day and p.status in ('applied','invited')))
              )
            order by md5(target.id::text || v.id::text)
            limit remaining
          loop
            insert into circuito.openings(occurrence_id,category,spots,title,note,closed)
              values(target.id,vendor.category,1,vendor.name,'Banca de teste confirmada / Confirmed QA stall',true)
              returning id into spot;
            insert into circuito.participations(opening_id,vendor_id,status)
              values(spot,vendor.id,'confirmed');
          end loop;
        end loop;
      end $$;
    ''')
    lines.append('commit;')
    apply_local('\n'.join(lines))


def seed(data, pictures, start, accounts, replace_fixtures, *, production_counts=None):
    places = catalogs()
    legacy = production_counts is not None
    lines = ['begin;', "select pg_advisory_xact_lock(hashtextextended('comabem:marketplace-qa:v1',0));",
             'create temporary table qa_accounts (role text primary key, email text not null, id uuid) on commit drop;']
    for role, email in accounts.items():
        lines.append(insert('qa_accounts', role=role, email=email))
    lines += [
        'update qa_accounts a set id=u.id from auth.users u where lower(u.email)=lower(a.email) and u.email_confirmed_at is not null;',
        """do $$ begin
          if (select count(distinct id) from qa_accounts)<>3
            or exists(select 1 from qa_accounts q where not exists(select 1 from circuito.account_roles a where a.account_id=q.id))
          then raise exception 'QA seed needs three distinct existing, verified ComaBem accounts'; end if;
        end $$;""",
    ]

    def add(table, **fields):
        lines.append(insert('circuito.' + table, **fields))

    def actor(role):
        return '@qa:' + role + '@'

    def profile_photos(pool, index, count):
        selected = assets(pictures, pool, index, count)
        return [image for _, image in selected], '\n'.join(credit(item) for item, _ in selected)

    market_ids = {region: [fixture_id(f'{region}/market/{i}') for i, _ in enumerate(rows)]
                  for region, rows in data['markets'].items()}
    vendor_ids = {region: [fixture_id(f'{region}/vendor/{i}') for i, _ in enumerate(rows)]
                  for region, rows in data['vendors'].items()}
    markets = sql_ids(mid for ids in market_ids.values() for mid in ids)
    vendors = sql_ids(vid for ids in vendor_ids.values() for vid in ids)
    for table, ids, role in [('markets', markets, 'organizer'), ('vendors', vendors, 'vendor')]:
        lines.append(f"""do $$ begin
          if exists(select 1 from circuito.{table} where id in {ids}
            and owner_id is distinct from (select id from qa_accounts where role={sql_value(role)}))
          then raise exception 'Existing fixture IDs belong to another account'; end if;
        end $$;""")
    if legacy:
        tables = ('markets', 'vendors', 'occurrences', 'openings', 'participations', 'notifications')
        lines.append('lock table ' + ','.join('circuito.' + table for table in tables) + ' in share row exclusive mode;')
        conditions = ' or '.join(f'(select count(*) from circuito.{table})<>{count}'
                                 for table, count in zip(tables, production_counts))
        lines.append(f'''do $$ begin
          if (select max(version) from supabase_migrations.schema_migrations) is distinct from '20261208000078'
            or {conditions} then raise exception 'Production schema or inventory changed after backup'; end if;
        end $$;''')
        lines += ['delete from circuito.notifications;', 'delete from circuito.markets;',
                  'delete from circuito.vendors;', 'delete from circuito.profile_blocks;']
        for _, location, *_ in data['markets']['MA']:
            city, _, lat, lng, name = places['MA'][location]
            lines.append(insert('public.municipalities', id=city, name=name, state='MA', center_lat=lat,
                                center_lng=lng, country_code='US'))
    elif replace_fixtures:
        lines += [f'delete from circuito.notifications where market_id in {markets} or vendor_id in {vendors};',
                  f'delete from circuito.markets where id in {markets};',
                  f'delete from circuito.vendors where id in {vendors};']
    else:
        lines.append(f"""do $$ begin
          if exists(select 1 from circuito.markets where id in {markets}) or
            exists(select 1 from circuito.vendors where id in {vendors})
          then raise exception 'Fixture set already exists; use the scoped refresh option'; end if;
        end $$;""")

    for region, market_rows in data['markets'].items():
        pt = region == 'DF'
        vendor_rows = data['vendors'][region]
        for index, (name, category, specialty, pool) in enumerate(vendor_rows):
            location = market_rows[index % len(market_rows)][1]
            city, region_id, _, _, neighborhood = places[region][location]
            images, credits = profile_photos(pool, index, len(pictures[pool]))
            region_note = f"Perfil fictício de teste. {specialty} em {neighborhood}." if pt else f"Fictional QA business. Find {specialty.lower()} in {neighborhood}."
            phone = f'556190000{1000 + index:04d}' if pt else f'161755501{index:02d}'
            vid = vendor_ids[region][index]
            add('vendors', id=vid, owner_id=actor('vendor'), name=name, owner_name='ComaBem QA',
                category=category, categories=[category], subcategories=json.dumps({category: [specialty]}, ensure_ascii=False),
                description=region_note + '\n' + credits, city_id=city, df_region_id=region_id, phone=phone, published=True,
                avatar=images[0], photos=images, hero_photos=images, product_descriptions=[specialty] * len(images),
                available_from=start + timedelta(days=40) if index == 24 else None,
                available_until=start + timedelta(days=12) if index == 23 else None)
            if index % 5:
                review_id = fixture_id(f'{region}/vendor-review/{index}')
                add('vendor_ratings', target=vid, reviewer=actor('visitor'), review_id=review_id, stars=2 + index % 4,
                    comment='Atendimento simpático e banca bem organizada.' if pt else 'Friendly service and a thoughtfully arranged stall.',
                    photo=images[-1] if index % 4 == 1 and len(images[-1]) <= 98_304 else None)
                if index == 1:
                    add('vendor_review_reports', review_id=review_id, reporter=actor('vendor'),
                        reason='QA sample for moderator review of a vendor comment.')

        for index, (name, location, category, opens, closes) in enumerate(market_rows):
            mid = market_ids[region][index]
            prefix = f'{region}/market/{index}'
            city, region_id, lat, lng, neighborhood = places[region][location]
            pool = ('df-night' if index < 8 else 'df-day') if pt else 'ma-market'
            images, credits = profile_photos(pool, index * 3, 3)
            if pt:
                address = f'Praça de demonstração, {neighborhood} · ponto fictício'
                description = f"Feira fictícia para testes em {neighborhood}. {'Programação noturna' if index < 8 else 'Programação diurna'}, com expositores locais."
            else:
                address = f'{neighborhood} demonstration square · fictional venue'
                description = f'Fictional QA market in {neighborhood} featuring local stalls and small businesses.'
            add('markets', id=mid, owner_id=actor('organizer'), name=name, category=category, categories=[category],
                city_id=city, df_region_id=region_id, address=address, lat=lat, lng=lng,
                phone=f'556190000{2000 + index:04d}' if pt else f'161755501{index + 40:02d}', published=True,
                description=description + '\n' + credits, avatar=images[0], photos=images, hero_photos=images)
            first = start + timedelta(days=index % 4)
            recurring = index % 2 == 0
            horizon = first + timedelta(days=140)
            days = [first, first + timedelta(days=7), first + timedelta(days=14), first - timedelta(days=7), horizon]
            event_ids = [fixture_id(f'{prefix}/date/{slot}') for slot, _ in enumerate(days)]
            canceled = index % 3 == 0
            for slot, day in enumerate(days):
                add('occurrences', id=event_ids[slot], market_id=mid, day=day, starts=opens, ends=closes,
                    generated=recurring and slot < 3, canceled=slot == 2 and canceled,
                    **({} if legacy else {'custom_selected': not recurring and slot < 3}))
            if recurring:
                add('schedules', market_id=mid, weekdays=[(first.weekday() + 1) % 7],
                    first_day=first, last_day=days[2] if index % 4 == 2 else None, starts=opens, ends=closes,
                    **({} if legacy else {'frequency': 'weekly', 'generated_through': days[2]}))
            elif not legacy:
                add('schedules', market_id=mid, frequency='custom', weekdays=[], first_day=first, last_day=days[2],
                    generated_through=days[2], starts=opens, ends=closes)

            def opening(code, title, slot=0, kind='any', state='open', scope=None, fee=None, deadline=None):
                oid = fixture_id(f'{prefix}/opening/{code}')
                selected_dates = '{' + ','.join(event_ids[i] for i in scope) + '}' if isinstance(scope, list) else None
                add('openings', id=oid, occurrence_id=event_ids[slot], title=title, category=kind, spots=1,
                    closed=state == 'closed', fee_cents=fee,
                    fee_frequency='occurrence' if fee else 'na', selected_dates=selected_dates, recurring=scope == 'weekly',
                    deadline=deadline, note='Vaga fictícia de teste.' if pt else 'Fictional listing for QA.')
                return oid

            def participation(oid, vendor_index, status):
                add('participations', id=fixture_id(f'{oid}/vendor/{vendor_index}'), opening_id=oid,
                    vendor_id=vendor_ids[region][vendor_index], status=status,
                    note='Banca pequena com estrutura própria.' if pt else 'Small stall with our own setup.')

            primary = index * 2
            booked_category = vendor_rows[primary][1]
            opening('any', 'Inscrições abertas / Apply here', fee=(None, 0, 4500)[index % 3])
            opening('other', 'Outros / Accepts any category', kind='other', scope=[0, 1])
            opening('deadline', 'Inscrições encerradas / Past deadline', deadline=start - timedelta(days=1))
            opening('closed', 'Vaga fechada / Closed', state='closed')
            participation(opening('past', 'Participação anterior / Past booking', slot=3, kind=booked_category), primary, 'confirmed')
            participation(opening('confirmed', 'Banca confirmada / Confirmed', kind=booked_category), primary, 'confirmed')
            for status, label in [('applied','Em análise / Pending'), ('declined','Recusada / Declined'),
                                  ('withdrawn','Retirada / Withdrawn'), ('invited','Convite / Invitation'), ('canceled','Cancelada / Canceled')]:
                participation(opening(status, label, slot=1 if status in ('declined','withdrawn') else 0), primary + 1, status)
            if recurring:
                opening('series', 'Série semanal / Weekly series', scope='weekly')
            if canceled:
                opening('canceled-date', 'Data cancelada / Canceled date', slot=2)
            if index % 4:
                review_id = fixture_id(f'{prefix}/review')
                add('market_ratings', target=mid, reviewer=actor('visitor'), review_id=review_id, stars=2 + index % 4,
                    comment='Gostei das bancas e da organização.' if pt else 'I liked the stalls and the layout.',
                    photo=images[-1] if index % 3 == 1 and len(images[-1]) <= 98_304 else None)
                if index == 1 and not legacy:
                    add('market_review_reports', review_id=review_id, reporter=actor('organizer'),
                        reason='QA sample for moderator review of a market comment.')

    # Keep historical inbox samples. Real pushes are exercised by live tester actions.
    lines.append(f'delete from circuito.push_deliveries where notification_id in '
                 f'(select id from circuito.notifications where market_id in {markets} or vendor_id in {vendors});')
    lines.append('commit;')
    result = '\n'.join(lines)
    for role in accounts:
        result = result.replace(sql_value(actor(role)), f'(select id from qa_accounts where role={sql_value(role)})')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--local', action='store_true', help='Apply only to the local ComaBem Docker database.')
    mode.add_argument('--export-sql', type=Path, help='Write a transaction for review without applying it.')
    mode.add_argument('--expand-local', action='store_true', help='Add gallery images and fill upcoming QA rosters in local Docker.')
    parser.add_argument('--start', type=date.fromisoformat)
    parser.add_argument('--production-counts', type=int, nargs=6, metavar='COUNT',
                        help='Export a full marketplace replacement for schema 78 guarded by the backed-up inventory.')
    parser.add_argument('--replace-fixtures', action='store_true', help='Replace only this seed’s matching, tester-owned fixture IDs.')
    for role in ('organizer', 'vendor', 'visitor'):
        parser.add_argument(f'--{role}-email')
    args = parser.parse_args()
    if not args.expand_local and args.start is None:
        parser.error("A seed needs --start.")
    if args.production_counts is not None and (not args.export_sql or args.replace_fixtures):
        parser.error('Production replacement requires a reviewed SQL export and cannot be combined with fixture refresh.')
    accounts = {'organizer': args.organizer_email, 'vendor': args.vendor_email, 'visitor': args.visitor_email}
    if args.local:
        defaults = {'organizer': local_emails['organizer'], 'vendor': local_emails['vendor'], 'visitor': local_emails['visitor-0']}
        accounts = {role: email or defaults[role] for role, email in accounts.items()}
    if not args.expand_local and any(not email for email in accounts.values()):
        parser.error('Export requires the exact emails of three existing tester accounts.')
    data = json.loads(FIXTURES.read_text(encoding='utf-8-sig'))
    media = json.loads(MEDIA.read_text(encoding='utf-8-sig'))
    pictures = {pool: [(item, photo(item['url'])) for item in items] for pool, items in media.items()}
    if args.expand_local:
        expand_local(data, pictures)
        print('Expanded the local vendor galleries and upcoming lineups.')
        return
    transaction = seed(data, pictures, args.start, accounts, args.replace_fixtures, production_counts=args.production_counts)
    if args.export_sql:
        with args.export_sql.open('x', encoding='utf-8') as output:
            output.write(transaction)
    else:
        apply_local(transaction)
    print(f'Prepared 20 markets, 50 businesses, and {sum(map(len, pictures.values()))} photos.')


if __name__ == '__main__':
    main()
