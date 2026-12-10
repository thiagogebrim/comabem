"""Regenerate the bundled font and glyph map after adding a Material Community icon."""

import json
import re
from pathlib import Path

from fontTools import subset

root = Path(__file__).resolve().parents[1]
base = root / 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons'
glyphs = json.loads((base / 'glyphmaps/MaterialCommunityIcons.json').read_text(encoding='utf-8'))
sources = [root / 'App.tsx', *(root / 'src').rglob('*.tsx'), *(root / 'src').rglob('*.ts')]
literals = set()
for source in sources:
    literals.update(re.findall(r"""['"]([a-z0-9-]+)['"]""", source.read_text(encoding='utf-8')))
used = {name: code for name, code in glyphs.items() if name in literals}
options = subset.Options()
options.name_IDs = ['*']
font = subset.load_font(base / 'Fonts/MaterialCommunityIcons.ttf', options)
subsetter = subset.Subsetter(options=options)
subsetter.populate(unicodes=set(used.values()))
subsetter.subset(font)
font.save(root / 'assets/comabem-icons.ttf')
(root / 'src/icon-glyphs.json').write_text(json.dumps(used, indent=2) + '\n', encoding='utf-8')
print(f'Subset contains {len(used)} Material Community Icons')
