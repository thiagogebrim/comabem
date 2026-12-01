import createIconSet from '@expo/vector-icons/createIconSet';
import glyphMap from '@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json';

// Keep the font outside assets/node_modules: static hosts can exclude that directory.
export default createIconSet(glyphMap, 'comabem-icons', require('../assets/comabem-icons.ttf'));
