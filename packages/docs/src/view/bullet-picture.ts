/** Size a bullet picture is drawn at: whole, inside a square of one em. */
export function bulletPictureBox(
  picture: { width: number; height: number },
  emPx: number,
): { width: number; height: number } {
  const scale = emPx / Math.max(picture.width, picture.height);
  return { width: picture.width * scale, height: picture.height * scale };
}
