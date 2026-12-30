// No push arrives. What the phone says about notifications is up to the scenario (`notifications`); a question is
// answered with yes.
const subscription = () => ({ remove: () => {} });
const ANSWERS = {
  allowed: { status: "granted", granted: true, canAskAgain: true },
  refused: { status: "denied", granted: false, canAskAgain: false },
  notAsked: { status: "undetermined", granted: false, canAskAgain: true },
};
const answer = async () => ANSWERS[globalThis.__preview?.notifications ?? "refused"];
const ask = async () => {
  if (globalThis.__preview?.notifications === "notAsked") globalThis.__preview.notifications = "allowed";
  return answer();
};

module.exports = {
  DEFAULT_ACTION_IDENTIFIER: "default",
  AndroidImportance: { DEFAULT: 3, HIGH: 4 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  PermissionStatus: { DENIED: "denied", GRANTED: "granted", UNDETERMINED: "undetermined" },
  setNotificationHandler: () => {},
  setNotificationChannelAsync: async () => null,
  addPushTokenListener: subscription,
  addNotificationReceivedListener: subscription,
  addNotificationResponseReceivedListener: subscription,
  getPermissionsAsync: answer,
  requestPermissionsAsync: ask,
  getLastNotificationResponse: () => null,
  getLastNotificationResponseAsync: async () => null,
  useLastNotificationResponse: () => null,
  clearLastNotificationResponse: () => {},
  dismissAllNotificationsAsync: async () => {},
  getDevicePushTokenAsync: async () => {
    throw new Error("The preview has no push");
  },
};
