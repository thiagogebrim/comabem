import createIconSet from '@expo/vector-icons/createIconSet';
import glyphMap from './icon-glyphs.json';

// Regenerate the glyph map and font with scripts/subset-icons.py when adding icons.
export default createIconSet(glyphMap, 'comabem-icons', require('../assets/comabem-icons.ttf'));
