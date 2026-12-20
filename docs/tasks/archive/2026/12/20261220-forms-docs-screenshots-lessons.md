# Lessons: Forms docs screenshots

- A docs task's todo needs a screenshots item: #1333 split and rewrote nine
  pages against STYLE.md's page anatomy but never listed the overview and
  tutorial shots, so none were taken.
- Parallel capture agents signed in as the same user show up as each
  other's collaborators (second avatar, colored dot on the outline row).
  Give each agent its own document, or retake shared-document shots
  serially after the agents finish.
- Capture docs shots with a demo user and workspace, never the developer's
  own account: the sidebar prints the signed-in email.
- Closing a form through the API takes both `PUT live-settings
  {accepting:false}` and the same `settings.accepting` in the definition;
  otherwise the builder shows "Publish 1 change" and the next publish
  reopens the form.

## Self-review

- Round 1: clean (no blocking). Took one minor: the todo and commit said
  11 images, there are 10. Left: the Send form shot shows a localhost link
  and the overview preview shows the capture machine's time zone (KST);
  both match what a self-hosted dev sees and change nothing in the steps.
