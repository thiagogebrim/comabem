alter table circuito.openings add column subcategory text check (char_length(subcategory) between 1 and 40);
alter table circuito.openings add column invite_only boolean not null default false;

create or replace function circuito.single_store_opening() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.spots<>1 and (tg_op='INSERT' or new.spots<>old.spots) and new.subcategory is null
    and not exists(select 1 from circuito.openings where id=new.series_opening_id and subcategory is not null) then
    raise exception 'single_store_opening';
  end if;
  return new;
end $$;

create table circuito.opening_batches (
  owner_id uuid references auth.users on delete cascade,
  request_id uuid,
  request jsonb not null,
  opening_ids uuid[] not null default '{}',
  primary key (owner_id,request_id)
);
revoke all on circuito.opening_batches from public,anon,authenticated;

-- Dates and terms are validated under the same locks as booking and schedule edits.
create function circuito.validate_roster_terms(p_market uuid,p_dates uuid[],p_recurring boolean,p_fee integer,p_frequency text,p_note text)
returns uuid[] language plpgsql set search_path='' as $$
declare m circuito.markets; dates uuid[];
begin
  select * into m from circuito.markets where id=p_market and owner_id=circuito.require_role('admin') and published for share;
  if not found then raise exception 'profile_unavailable'; end if;
  if p_recurring is null or p_dates is null or cardinality(p_dates) not between 1 and 100
    or (p_recurring and cardinality(p_dates)<>1)
    or p_fee not between 0 and 999999999 or p_frequency is null or p_frequency not in ('na','monthly','occurrence')
    or length(coalesce(p_note,''))>600 then raise exception 'invalid_selection'; end if;
  if p_recurring then
    perform 1 from circuito.schedules where market_id=p_market for share;
    if not found then raise exception 'invalid_opening_dates'; end if;
  end if;
  perform 1 from circuito.occurrences where market_id=p_market and id=any(p_dates) order by day,id for update;
  select array_agg(d.id order by d.day,d.id) into dates from circuito.occurrences d
    where d.market_id=p_market and d.id=any(p_dates) and not d.canceled and not circuito.ended(d.day,d.ends,m.city_id);
  if cardinality(p_dates) is distinct from cardinality(dates) then raise exception 'invalid_opening_dates'; end if;
  return dates;
end $$;
revoke all on function circuito.validate_roster_terms(uuid,uuid[],boolean,integer,text,text) from public,anon,authenticated;

create function circuito.opening_subcategory_allowed(p_category text,p_label text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(('{"food":["Cachorro-quente","Hambúrguer","Pizza","Sanduíches","Pastéis","Salgados","Tapioca","Comida de rua","Churrasco","Comida regional","Comida vegetariana","Comida vegana","Frutos do mar","Massas","Sopas e caldos","Marmitas","Pães","Bolos e tortas","Doces","Chocolates","Sorvetes","Açaí","Biscoitos e cookies","Sobremesas geladas","Sucos","Café","Chás","Vitaminas e smoothies","Refrigerantes","Cervejas artesanais","Vinhos","Coquetéis","Bebidas sem álcool","Frutas e verduras","Ovos e laticínios","Queijos","Mel e geleias","Conservas e molhos","Temperos e especiarias","Produtos sem glúten","Produtos sem lactose"],"retail":["Decoração","Utilidades domésticas","Cozinha e mesa","Presentes","Papelaria","Livros e revistas","Plantas e flores","Jardinagem","Cosméticos","Perfumaria","Produtos para cabelo","Cuidados com a pele","Óculos","Malas e mochilas","Artigos para pets","Produtos de bem-estar","Eletrônicos","Acessórios para celular","Brinquedos","Jogos de tabuleiro","Colecionáveis","Artigos esportivos","Instrumentos e acessórios","Produtos de segunda mão"],"crafts":["Cerâmica","Crochê e tricô","Bordado","Macramê","Costura criativa","Marcenaria artesanal","Couro artesanal","Vidro artesanal","Arte em resina","Cestaria e fibras naturais","Pinturas","Ilustrações","Esculturas","Gravuras","Velas artesanais","Sabonetes artesanais","Decoração artesanal","Papel artesanal","Joias artesanais","Bijuterias artesanais","Bolsas artesanais","Bonecos e amigurumi","Presentes personalizados","Artesanato reciclado","Encadernação artesanal","Personalização ao vivo"],"music":["Samba e pagode","Forró","Sertanejo","MPB e bossa nova","Rock","Pop","Jazz e blues","Hip-hop e rap","Reggae","Música eletrônica","Música clássica","Música latina","Música gospel","Country e folk","Artista solo","Duos e trios","Bandas","DJ","Show acústico","Música instrumental","Corais","Percussão","Karaokê","Palco aberto","Sessões de improviso","Rodas de música","Oficinas de música"],"entertainment":["Teatro","Dança","Comédia e stand-up","Circo","Mágica","Contação de histórias","Exposições de arte","Sessões de cinema","Poesia e saraus","Recreação infantil","Pintura facial","Brinquedos infláveis","Jogos e competições","Oficinas criativas","Sessões de autógrafos","Encontros temáticos","Desfiles","Demonstrações culinárias","Degustações","Visitas guiadas","Experiências imersivas","Eventos esportivos","Aulas abertas","Atividades ao ar livre","Sessões de fotos temáticas"],"clothing":["Moda feminina","Moda masculina","Moda infantil","Moda bebê","Moda unissex","Moda plus size","Moda gestante","Moda adaptada","Camisetas e blusas","Calças e shorts","Vestidos e saias","Jaquetas e casacos","Moda praia","Roupas esportivas","Roupas íntimas e pijamas","Moda festa","Moda sustentável","Brechó e moda vintage","Calçados","Bolsas e carteiras","Chapéus e bonés","Cintos","Lenços e echarpes","Meias","Roupas personalizadas"],"other":["Fotografia e vídeo","Beleza e estética","Tatuagem e piercing","Reparos e manutenção","Serviços para eventos","Serviços para pets","Consultoria","Turismo e passeios","Cursos e oficinas","Projetos sociais","Associações e cooperativas","Ações beneficentes","Voluntariado","Iniciativas de acessibilidade","Projetos culturais","Divulgação comunitária","Reciclagem e reaproveitamento","Produtos ecológicos","Feiras de troca","Adoção responsável","Educação ambiental","Atividades de bem-estar","Yoga e meditação"]}'::jsonb -> p_category) ? p_label,false)
$$;
revoke all on function circuito.opening_subcategory_allowed(text,text) from public,anon,authenticated;

create function public.circuito_publish_opening_batch(p_market uuid,p_request uuid,p_dates uuid[],p_recurring boolean,
  p_fee integer,p_frequency text,p_note text,p_rows jsonb)
returns uuid[] language plpgsql security definer set search_path='' as $$
declare actor uuid:=circuito.require_role('admin'); batch circuito.opening_batches; dates uuid[]; saved uuid;
  row_data record; description text:=btrim(coalesce(p_note,''));
  payload jsonb:=jsonb_build_array(p_market,p_dates,p_recurring,p_fee,p_frequency,description,p_rows);
begin
  if p_request is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'invalid_selection'; end if;
  if jsonb_array_length(p_rows) not between 1 and 30 then raise exception 'invalid_selection'; end if;
  insert into circuito.opening_batches(owner_id,request_id,request) values(actor,p_request,payload)
    on conflict do nothing;
  select * into batch from circuito.opening_batches where owner_id=actor and request_id=p_request for update;
  if batch.request is distinct from payload then raise exception 'batch_request_changed'; end if;
  if cardinality(batch.opening_ids)>0 then return batch.opening_ids; end if;

  dates:=circuito.validate_roster_terms(p_market,p_dates,p_recurring,p_fee,p_frequency,description);
  if exists (select 1 from jsonb_to_recordset(p_rows) as r(category text,subcategory text)
    group by r.category,lower(regexp_replace(btrim(r.subcategory),'[[:space:]]+',' ','g')) having count(*)>1)
  then raise exception 'duplicate_opening_pair'; end if;

  for row_data in select * from jsonb_to_recordset(p_rows) as r(category text,subcategory text,title text,spots integer)
  loop
    if row_data.category is null or not (row_data.category=any(circuito.profile_categories()))
      or not circuito.opening_subcategory_allowed(row_data.category,row_data.subcategory)
      or row_data.spots is null or row_data.spots not between 1 and 200
      or row_data.title is null or char_length(btrim(row_data.title)) not between 2 and 100
    then raise exception 'invalid_opening_row'; end if;
    insert into circuito.openings (occurrence_id,category,subcategory,title,spots,fee_cents,fee_frequency,note,recurring,selected_dates)
    values (dates[1],row_data.category,regexp_replace(btrim(row_data.subcategory),'[[:space:]]+',' ','g'),btrim(row_data.title),
      row_data.spots,p_fee,p_frequency,description,p_recurring,case when not p_recurring then dates end)
    returning id into saved;
    batch.opening_ids:=array_append(batch.opening_ids,saved);
  end loop;

  update circuito.opening_batches set opening_ids=batch.opening_ids where owner_id=actor and request_id=p_request;
  return batch.opening_ids;
end $$;
revoke all on function public.circuito_publish_opening_batch(uuid,uuid,uuid[],boolean,integer,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.circuito_publish_opening_batch(uuid,uuid,uuid[],boolean,integer,text,text,jsonb) to authenticated;
