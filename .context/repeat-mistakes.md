# Repeat mistakes

Mistakes that happened more than once here, and what stops each one now. The author of a fix updates the table in the same PR ([how](./agent-workflow.md#while-you-work)). Remove a row once the mistake is impossible.

| Mistake                                                           | PRs                                             | What stops it now                                                                                       |
| ----------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The app shows something wrong when an answer is slow, lost or old | #1035 #1041 #1109 #1110 #1121 #1123 #1127 #1130 | Nothing yet, [EV-387](https://linear.app/mehrshadfb/issue/EV-387)                                       |
| A test can't fail: it passes without the code it is for           | #952 #1036 #1092                                | The reviewer, by hand: `.context/pr-reviews.md`, `Check the tests`                                      |
| Words are cut or hidden with large text                           | #968 #994 #998 #1037 #1040 #1045                | Nothing yet, [EV-387](https://linear.app/mehrshadfb/issue/EV-387)                                       |
| A library doesn't work the way we believed                        | #878 #1107 #1116                                | Only for #1107: `mobile/scripts/expo-image-blur.test.ts`, `expo-image still halves a blur on an iPhone` |
