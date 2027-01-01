/* Shared by locales awaiting a translation of the delivery scene. */
export const deliveryPage = {
  'delivery.title': 'Just ask. dokod handles everything.',
  'delivery.ache': 'dokod gets started right away, sees the work through and checks it all. You just review the results.',
  'delivery.a1': 'You ask, dokod assigns the work',
  'delivery.a2': 'No splitting up tasks or picking agents and computers.',
  'delivery.b1': 'Change plans as you go',
  'delivery.b2': 'Add tasks and files while the app is taking shape.',
  'delivery.c1': 'Checked before you get it',
  'delivery.c2': 'Sign-in and chat tested. App and report ready to open.',
  'delivery.pic': 'On the left you send dokod four messages. On the right, the dokod app keeps growing. Claude Code never stops: it compares five rivals and sketches an app design, builds the app from it with sign-in and chat, and adds tasks and files when you ask midway. Then it runs automated tests, finds that chat fails, fixes it and tests again until all four pass. The app is stamped Verified and lands in the chat with its test report.',
};
export const delivery = {
  requests: ['Compare 5 rivals and draft an app design', 'Build the app from the design with login and chat', 'Add tasks and files too', 'Run automated tests on all of it'],
  titles: ['App design', 'dokod app', 'Test report'],
  replies: ['OK, starting now', 'OK, building from the design', 'Got it, adding them now', 'OK, sign-in through files'],
  done: 'All done and verified',
  /* The words in each message that fly onto the app. They must match the text of requests. */
  picks: [['app design'], ['login', 'chat'], ['tasks', 'files'], ['automated tests']],
  steps: ['Sign in', 'Chat', 'Tasks', 'Files'],
  testing: 'Automated tests',
  failed: 'Failed',
  fixed: 'Fixed',
  stamp: 'Verified',
};
