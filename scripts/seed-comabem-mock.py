
import base64,io,json,uuid,random
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
random.seed(31)
def image(label,kind,index):
 im=Image.new('RGB',(480,360),'#fcf5e4');d=ImageDraw.Draw(im)
 palette=['#173419','#b52d23','#b57612','#477571','#795342'];c=palette[index%5]
 d.rounded_rectangle((12,12,468,348),radius=24,fill=c)
 if kind=='market':
  d.rectangle((90,130,390,245),fill='#fcf5e4')
  for x in range(90,390,50):d.polygon([(x,85),(x+50,85),(x+60,145),(x-10,145)],fill='#ffbe00' if x%100 else '#df4938')
  d.rectangle((110,160,370,235),fill=c);d.rectangle((75,244,405,260),fill='#ffbe00')
 else:
  d.ellipse((145,65,335,255),fill='#fcf5e4')
  if kind=='food':
   d.rounded_rectangle((178,113,302,141),radius=15,fill='#d99026');d.rectangle((178,150,302,163),fill='#45822b');d.rectangle((178,171,302,188),fill='#6c3420');d.rounded_rectangle((178,199,302,221),radius=12,fill='#d99026')
  elif kind=='music':
   d.line([(250,103),(250,201)],fill=c,width=10);d.line([(250,105),(289,94)],fill=c,width=10);d.ellipse((211,181,257,216),fill=c)
  else:
   d.rounded_rectangle((184,110,296,216),radius=15,outline=c,width=8);d.arc((211,79,269,149),180,360,fill=c,width=7)
 font=ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf',22)
 words=label.split();lines=['']
 for word in words:
  if len(lines[-1]+' '+word)>26:lines.append(word)
  else:lines[-1]+=(' ' if lines[-1] else '')+word
 for k,line in enumerate(lines):d.text((240,281+26*k),line,font=font,fill='#fff8e9',anchor='mm')
 b=io.BytesIO();im.save(b,'JPEG',quality=82)
 return base64.b64encode(b.getvalue()).decode()
def q(v):return "'"+str(v).replace("'","''")+"'"
sql=['begin;']
def insert(table,**fields):
 sql.append('insert into '+table+' ('+','.join(fields)+') values ('+','.join('null' if v is None else q(v) for v in fields.values())+');')
def user(email,role,name,phone):
 uid=str(uuid.uuid4())
 insert('auth.users',id=uid,instance_id='00000000-0000-0000-0000-000000000000',aud='authenticated',role='authenticated',email=email,email_confirmed_at='2026-11-30T12:00:00Z',raw_app_meta_data=json.dumps({'provider':'email','providers':['email']}),raw_user_meta_data='{}',created_at='2026-11-30T12:00:00Z',updated_at='2026-11-30T12:00:00Z')
 insert('auth.identities',id=str(uuid.uuid4()),user_id=uid,provider_id=uid,provider='email',identity_data=json.dumps({'sub':uid,'email':email,'email_verified':True}),created_at='2026-11-30T12:00:00Z',updated_at='2026-11-30T12:00:00Z')
 insert('circuito.account_roles',account_id=uid,role=role,name=name,phone=phone)
 return uid
markets=['Feira Sabores do Cerrado','Encontro da Asa Norte','Feira do Lago Criativo','Praça dos Sabores Brasília','Circuito Cultural do Guará','Feira Quintal Goiano','Encontro do Cerrado Goiânia','Sabores da Praça Goiânia','Feira Arte e Sabor','Vila Gastronômica Goiânia']
vendors=['Brasa do Cerrado','Dog da Praça','Pastel da Vila','Tapioca da Ana','Café da Esquina','Pizza na Roda','Açaí do Sol','Doce de Casa','Pão do Bairro','Caldo e Prosa','Espeto da Vila','Sabores Veganos','Churros da Lua','Sucos do Quintal','Queijo e Memória','Biscoitos da Serra','Artes da Terra','Cerâmica do Cerrado','Tramas da Vila','Ateliê Girassol','Flores do Quintal','Sebo da Praça','Som do Cerrado','Trio da Vila','Voz e Violão','Circo do Quintal','Teatro da Praça','Oficina das Cores']
market_ids=[];vendor_ids=[];date_ids={}
for i,name in enumerate(markets):
 phone='55'+('61' if i<5 else '62')+'90000'+str(1000+i)
 owner=user('organizador'+str(i+1)+'@comabem.example','admin','Responsável '+str(i+1),phone);mid=str(uuid.uuid4());market_ids.append(mid)
 pic=image(name,'market',i);city=5300108 if i<5 else 5208707
 insert('circuito.markets',id=mid,owner_id=owner,name=name,description='Feira fictícia para testes do ComaBem. Gastronomia, artesanato e atrações para toda a família.',category='food',city_id=city,address='Praça de demonstração '+str(i+1)+' — endereço fictício',lat=(-15.79 if i<5 else -16.68)+(i%5)*.012,lng=(-47.88 if i<5 else -49.25)+(i%5)*.013,phone=phone,published='true',avatar=pic,photos='{'+pic+'}')
 # Stagger dates to keep each vendor at one market at a time.
 for week in range(5):
  import datetime
  day=datetime.date.today()+datetime.timedelta(days=2+(i%5)+week*7)
  did=str(uuid.uuid4());date_ids[i,week]=did
  insert('circuito.occurrences',id=did,market_id=mid,day=day,starts='10:00',ends='18:00',generated='false')
 insert('circuito.schedules',market_id=mid,weekdays='{'+str((day.weekday()+1)%7)+'}',first_day=datetime.date.today()+datetime.timedelta(days=2+i%5),last_day=day,starts='10:00',ends='18:00')
for i,name in enumerate(vendors):
 group=i%10;phone='55'+('61' if group<5 else '62')+'90000'+str(2000+i)
 owner=user('expositor'+str(i+1)+'@comabem.example','vendor','Pessoa Expositora '+str(i+1),phone);vid=str(uuid.uuid4());vendor_ids.append(vid)
 cat='food' if i<16 else 'crafts' if i<21 else 'retail' if i==21 else 'music' if i<25 else 'entertainment'
 pic=image(name,cat,i)
 insert('circuito.vendors',id=vid,owner_id=owner,name=name,owner_name='Pessoa Expositora '+str(i+1),description='Negócio fictício de '+name+' criado para explorar os recursos do ComaBem.',category=cat,categories='{'+cat+'}',city_id=5300108 if group<5 else 5208707,phone=phone,published='true',avatar=pic,photos='{'+pic+'}')
 for week in range(5):
  opening=str(uuid.uuid4())
  insert('circuito.openings',id=opening,occurrence_id=date_ids[group,week],category=cat,spots=1,fee_cents=5000+(i%5)*1500,title='Participação de '+name,note='Participação fictícia para testes.',fee_frequency='occurrence')
  insert('circuito.participations',opening_id=opening,vendor_id=vid,status='confirmed',note='Participação de demonstração.')
for i,mid in enumerate(market_ids):
 for j in range(2):
  insert('circuito.openings',id=str(uuid.uuid4()),occurrence_id=date_ids[i,0],category='any' if j else 'food',spots=1,fee_cents=7500,title='Venha participar da nossa feira',note='Vaga fictícia aberta para testar inscrições.',fee_frequency='occurrence')
for i in range(8):
 uid=user('visitante'+str(i+1)+'@comabem.example','consumer','Visitante '+str(i+1),'556190000'+str(3000+i))
 for target in market_ids:insert('circuito.market_ratings',target=target,reviewer=uid,stars=random.choice([3,4,4,5,5]))
 for target in vendor_ids:insert('circuito.vendor_ratings',target=target,reviewer=uid,stars=random.choice([3,4,4,5,5]))
sql.append('commit;')
Path('scripts/mock-comabem-data.sql').write_text('\n'.join(sql),encoding='utf-8')
print('Prepared 10 markets, 28 vendors, 50 dates, 140 confirmed participations, and 20 open listings.')
