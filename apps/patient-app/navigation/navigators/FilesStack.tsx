import { createNativeStackNavigator, createNativeStackScreen } from '@react-navigation/native-stack';
import { isLiquidGlassSupported } from '@callstack/liquid-glass';
import { unifiedNativeStackHeaderOptions } from './headerOptions';

import RecordsScreen from '../screens/records/Records.screen';
import FilesUploadScreen from '../screens/files/FilesUpload.screen';
import FileViewerScreen from '../screens/files/FileViewer.screen';
import ExternalOpenConsentScreen from '../screens/files/ExternalOpenConsent.screen';
import BottomTabsHeaderRight from '../../components/BottomTabsHeaderRight';

const FilesStack = createNativeStackNavigator({
  screenOptions: {
    ...unifiedNativeStackHeaderOptions,
    headerStyle: {
      backgroundColor: isLiquidGlassSupported ? 'transparent' : undefined,
    },
  },
  screens: {
    FilesBrowserScreen: createNativeStackScreen({
      screen: RecordsScreen,
      options: {
        title: 'Records',
        headerLargeTitleEnabled: true,
        headerRight: () => <BottomTabsHeaderRight />,
      },
    }),
    FilesUploadScreen: createNativeStackScreen({
      screen: FilesUploadScreen,
      options: { title: 'Add Health Record', presentation: 'modal' },
    }),
    FileViewerScreen: createNativeStackScreen({
      screen: FileViewerScreen,
      options: { title: 'Preview', headerShown: false },
    }),
    ExternalOpenConsentScreen: createNativeStackScreen({
      screen: ExternalOpenConsentScreen,
      options: { title: 'Open in Another App', presentation: 'modal' },
    }),
  },
});

export default FilesStack;
