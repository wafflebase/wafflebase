/**
 * What few decks need, to be `import()`ed: decoders of old picture formats and
 * the layout of SmartArt saved without its shapes. In one module, so that they
 * are one chunk of the web app, whose number of chunks is limited.
 */
export { convertPicture } from './picture';
export { layOutSmartArt } from './smartart';
