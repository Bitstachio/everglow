// Push is off and can't be turned on.
const subscription = () => ({ remove: () => {} });
const denied = async () => ({ status: "denied", granted: false, canAskAgain: false });

module.exports = {
  DEFAULT_ACTION_IDENTIFIER: "default",
  AndroidImportance: { DEFAULT: 3, HIGH: 4 },
  IosAuthorizationStatus: {},
  setNotificationHandler: () => {},
  setNotificationChannelAsync: async () => null,
  addPushTokenListener: subscription,
  addNotificationReceivedListener: subscription,
  addNotificationResponseReceivedListener: subscription,
  getPermissionsAsync: denied,
  requestPermissionsAsync: denied,
  getLastNotificationResponse: () => null,
  getLastNotificationResponseAsync: async () => null,
  useLastNotificationResponse: () => null,
  clearLastNotificationResponse: () => {},
  dismissAllNotificationsAsync: async () => {},
  getDevicePushTokenAsync: async () => {
    throw new Error("The preview has no push");
  },
};
