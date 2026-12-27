/** Side of the square PowerPoint draws a bullet picture in, in em of the bullet. */
const PICTURE_EM = 0.7;

/** Size a bullet picture is drawn at: whole, inside that square. */
export function bulletPictureBox(
  picture: { width: number; height: number },
  emPx: number,
): { width: number; height: number } {
  const scale = (emPx * PICTURE_EM) / Math.max(picture.width, picture.height);
  return { width: picture.width * scale, height: picture.height * scale };
}
