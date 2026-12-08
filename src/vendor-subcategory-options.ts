import type { Category } from './circuito-api';

export const vendorSubcategoryOptions = {
  food: [
    { title: 'Refeições e lanches', labels: [
      'Cachorro-quente', 'Hambúrguer', 'Pizza', 'Sanduíches',
      'Pastéis', 'Salgados', 'Tapioca', 'Comida de rua',
      'Churrasco', 'Comida regional', 'Comida vegetariana', 'Comida vegana',
      'Frutos do mar', 'Massas', 'Sopas e caldos', 'Marmitas',
    ] },
    { title: 'Doces e padaria', labels: [
      'Pães', 'Bolos e tortas', 'Doces', 'Chocolates',
      'Sorvetes', 'Açaí', 'Biscoitos e cookies', 'Sobremesas geladas',
    ] },
    { title: 'Bebidas', labels: [
      'Sucos', 'Café', 'Chás', 'Vitaminas e smoothies',
      'Refrigerantes', 'Cervejas artesanais', 'Vinhos', 'Coquetéis',
      'Bebidas sem álcool',
    ] },
    { title: 'Produtos de feira', labels: [
      'Frutas e verduras', 'Ovos e laticínios', 'Queijos', 'Mel e geleias',
      'Conservas e molhos', 'Temperos e especiarias', 'Produtos sem glúten', 'Produtos sem lactose',
    ] },
  ],
  retail: [
    { title: 'Casa e presentes', labels: [
      'Decoração', 'Utilidades domésticas', 'Cozinha e mesa', 'Presentes',
      'Papelaria', 'Livros e revistas', 'Plantas e flores', 'Jardinagem',
    ] },
    { title: 'Cuidados e acessórios', labels: [
      'Cosméticos', 'Perfumaria', 'Produtos para cabelo', 'Cuidados com a pele',
      'Óculos', 'Malas e mochilas', 'Artigos para pets', 'Produtos de bem-estar',
    ] },
    { title: 'Tecnologia e lazer', labels: [
      'Eletrônicos', 'Acessórios para celular', 'Brinquedos', 'Jogos de tabuleiro',
      'Colecionáveis', 'Artigos esportivos', 'Instrumentos e acessórios', 'Produtos de segunda mão',
    ] },
  ],
  crafts: [
    { title: 'Materiais e técnicas', labels: [
      'Cerâmica', 'Crochê e tricô', 'Bordado', 'Macramê',
      'Costura criativa', 'Marcenaria artesanal', 'Couro artesanal', 'Vidro artesanal',
      'Arte em resina', 'Cestaria e fibras naturais',
    ] },
    { title: 'Arte e decoração', labels: [
      'Pinturas', 'Ilustrações', 'Esculturas', 'Gravuras',
      'Velas artesanais', 'Sabonetes artesanais', 'Decoração artesanal', 'Papel artesanal',
    ] },
    { title: 'Acessórios e personalização', labels: [
      'Joias artesanais', 'Bijuterias artesanais', 'Bolsas artesanais', 'Bonecos e amigurumi',
      'Presentes personalizados', 'Artesanato reciclado', 'Encadernação artesanal', 'Personalização ao vivo',
    ] },
  ],
  music: [
    { title: 'Gêneros musicais', labels: [
      'Samba e pagode', 'Forró', 'Sertanejo', 'MPB e bossa nova',
      'Rock', 'Pop', 'Jazz e blues', 'Hip-hop e rap',
      'Reggae', 'Música eletrônica', 'Música clássica', 'Música latina',
      'Música gospel', 'Country e folk',
    ] },
    { title: 'Formatos de apresentação', labels: [
      'Artista solo', 'Duos e trios', 'Bandas', 'DJ',
      'Show acústico', 'Música instrumental', 'Corais', 'Percussão',
    ] },
    { title: 'Música participativa', labels: [
      'Karaokê', 'Palco aberto', 'Sessões de improviso', 'Rodas de música',
      'Oficinas de música',
    ] },
  ],
  entertainment: [
    { title: 'Palco e cultura', labels: [
      'Teatro', 'Dança', 'Comédia e stand-up', 'Circo',
      'Mágica', 'Contação de histórias', 'Exposições de arte', 'Sessões de cinema',
      'Poesia e saraus',
    ] },
    { title: 'Família e lazer', labels: [
      'Recreação infantil', 'Pintura facial', 'Brinquedos infláveis', 'Jogos e competições',
      'Oficinas criativas', 'Sessões de autógrafos', 'Encontros temáticos', 'Desfiles',
    ] },
    { title: 'Experiências', labels: [
      'Demonstrações culinárias', 'Degustações', 'Visitas guiadas', 'Experiências imersivas',
      'Eventos esportivos', 'Aulas abertas', 'Atividades ao ar livre', 'Sessões de fotos temáticas',
    ] },
  ],
  clothing: [
    { title: 'Moda e públicos', labels: [
      'Moda feminina', 'Moda masculina', 'Moda infantil', 'Moda bebê',
      'Moda unissex', 'Moda plus size', 'Moda gestante', 'Moda adaptada',
    ] },
    { title: 'Peças e estilos', labels: [
      'Camisetas e blusas', 'Calças e shorts', 'Vestidos e saias', 'Jaquetas e casacos',
      'Moda praia', 'Roupas esportivas', 'Roupas íntimas e pijamas', 'Moda festa',
      'Moda sustentável', 'Brechó e moda vintage',
    ] },
    { title: 'Calçados e acessórios', labels: [
      'Calçados', 'Bolsas e carteiras', 'Chapéus e bonés', 'Cintos',
      'Lenços e echarpes', 'Meias', 'Roupas personalizadas',
    ] },
  ],
  other: [
    { title: 'Serviços', labels: [
      'Fotografia e vídeo', 'Beleza e estética', 'Tatuagem e piercing', 'Reparos e manutenção',
      'Serviços para eventos', 'Serviços para pets', 'Consultoria', 'Turismo e passeios',
    ] },
    { title: 'Educação e comunidade', labels: [
      'Cursos e oficinas', 'Projetos sociais', 'Associações e cooperativas', 'Ações beneficentes',
      'Voluntariado', 'Iniciativas de acessibilidade', 'Projetos culturais', 'Divulgação comunitária',
    ] },
    { title: 'Sustentabilidade e bem-estar', labels: [
      'Reciclagem e reaproveitamento', 'Produtos ecológicos', 'Feiras de troca', 'Adoção responsável',
      'Educação ambiental', 'Atividades de bem-estar', 'Yoga e meditação',
    ] },
  ],
} satisfies Record<Category, { title: string; labels: string[] }[]>;
