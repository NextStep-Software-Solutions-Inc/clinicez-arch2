import { createNativeStackNavigator, createNativeStackScreen } from '@react-navigation/native-stack';

import MessagesInboxScreen from '../screens/messages/MessagesInbox.screen';

const MessagesStack = createNativeStackNavigator({
  screenOptions: {
    headerShown: false,
  },
  screens: {
    MessagesInbox: createNativeStackScreen({
      screen: MessagesInboxScreen,
      options: {
        title: 'Messages',
        headerShown: false,
      },
    }),
  },
});

export default MessagesStack;
