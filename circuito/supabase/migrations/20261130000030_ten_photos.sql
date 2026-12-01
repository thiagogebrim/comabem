create or replace function circuito.photos(data jsonb) returns text[] language plpgsql immutable set search_path='' as $$
declare source text; photos text[] := '{}'; bytes bytea;
begin
  if data is null then return photos; end if;
  if jsonb_typeof(data)<>'array' then raise exception 'invalid_photos'; end if;
  if jsonb_array_length(data)>10 then raise exception 'invalid_photos'; end if;
  for source in select jsonb_array_elements_text(data) loop
    if source is null or length(source)>524288 or length(source)%4<>0 or source !~ '^[A-Za-z0-9+/]+={0,2}$' then raise exception 'invalid_photos'; end if;
    bytes := decode(source,'base64');
    if length(bytes)<5 or substring(bytes from 1 for 3)<>decode('ffd8ff','hex') or substring(bytes from length(bytes)-1)<>decode('ffd9','hex') then
      raise exception 'invalid_photos';
    end if;
    photos := array_append(photos, source);
  end loop;
  return photos;
end $$;

