import { createNativeStackNavigator, createNativeStackScreen } from '@react-navigation/native-stack';
import { isLiquidGlassSupported } from '@callstack/liquid-glass';
import { Platform } from 'react-native';
import { unifiedNativeStackHeaderOptions } from './headerOptions';

import RecordsScreen from '../screens/records/Records.screen';
import FilesUploadScreen from '../screens/files/FilesUpload.screen';
import FileViewerScreen from '../screens/files/FileViewer.screen';
import ExternalOpenConsentScreen from '../screens/files/ExternalOpenConsent.screen';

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
        headerShown: false,
      },
    }),
    FilesUploadScreen: createNativeStackScreen({
      screen: FilesUploadScreen,
      options: {
        title: 'Add Health Record',
        presentation: Platform.OS === 'ios' ? 'modal' : 'card',
        headerShown: false,
      },
    }),
    FileViewerScreen: createNativeStackScreen({
      screen: FileViewerScreen,
      options: { title: 'Preview', headerShown: false },
    }),
    ExternalOpenConsentScreen: createNativeStackScreen({
      screen: ExternalOpenConsentScreen,
      options: {
        title: 'Open in Another App',
        presentation: Platform.OS === 'ios' ? 'modal' : 'card',
        headerShown: false,
      },
    }),
  },
});

export default FilesStack;
