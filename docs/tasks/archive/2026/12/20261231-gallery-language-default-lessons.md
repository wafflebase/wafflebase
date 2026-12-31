# Lessons — default language of the public gallery

- Node has `navigator.languages` too, and it is the machine's. A `dom-free` test
  that reaches the browser's language must mock it, or it fails on a Korean Mac.
