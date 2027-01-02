/**
 * Glyph advances of Noto Sans KR and Noto Serif KR, the faces a PDF of a Hangul
 * document is laid out and drawn in (`PdfFaceMeasurer`). The editor paints
 * others, so a paragraph that is to break its lines where the PDF does needs
 * these numbers: a browser need not have loaded the files, and Google Fonts
 * serves a cut of the serif one with wider digits.
 *
 * In 1/1000 em, regular and bold, for `CHARS` in turn; `555x10` is ten times 555.
 */
import { NEEDS_CJK_FONT } from '../export/pdf-script.js';
import { hasHangul, isSerifFamily } from './fonts.js';
import { parseWidths } from './hangul-faces.js';

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i)).join('');

const CHARS = range(0x20, 0x7e) + range(0xa1, 0xac) + range(0xae, 0xff)
  + '\u2011\u2012\u2013\u2014\u2018\u2019\u201A\u201C\u201D\u201E\u2022\u2024\u2032\u2033\u2039\u203A\u203C\u2074'
  + '\u20A9\u20AB\u20AC\u2113\u2116\u2122\u2212\u2219\u223C\u22C5\u2713';

const SANS = {
  syllable: 0.92,
  widths: [
    [
      '224 323 474 555x2 921 680 278 338x2 467 555 278 347 278 392 555x10 278x2 555x3 474 946 608 657 638 688 589',
      '552 689 728 293 535 646 543 812 723 742 633 742 635 596 599 721 575 878 573 531 603 338 392 338 555 559 606',
      '563 618 510 620 554 325 564 607 275x2 552 284 926 610 606 620x2 388 468 377 607 521 802 498 521 475 338 270',
      '338 555 323 555x4 270 1000 606 832 386 479 555 473 606 370 1000 411x2 606 628 1000 561 606 411 407 479 873',
      '903 889 474 608x6 918 638 589x4 293x4 712 723 742x5 1000 742 721x4 531 652 643 563x6 877 510 554x4 275x4 608',
      '610 606x5 1000 606 607x4 521 620 521 347 536x2 894 278x3 474x3 340 278x2 474 302x2 613 411 555x3 457 997 711',
      '555 561 555 561 683',
    ].join(' '),
    [
      '227 370 574 590x2 963 740 325 378x2 507 590 325 370 325 387 590x10 325x2 590x3 514 1007 641 681 656 714 615',
      '585 717 757 330 568 686 578 853 749 770 667 770 682 624 625 748 619 915 627 580 613 378 387 378 590 567 626',
      '591 644 527 644 581 372 597 640 304 306 604 315 964 641 626 644x2 436 495 421 637 576 863 562 574 511 378',
      '296 378 590 370 590x4 296 1000 626 849 403 529 590 513 626 404 1000 424x2 626 664 1000 592 626 424 420 529',
      '909 948 921 514 641x6 951 656 615x4 330x4 742 749 770x5 1000 770 748x4 580 690 700 591x6 891 527 581x4 304x4',
      '630 641 626x5 1000 626 637x4 574 644 574 370 544x2 908 325x3 574x3 378 325x2 574 324x2 677 424 590x3 514',
      '1074 760 590 592 590 592 723',
    ].join(' '),
  ].map((row) => parseWidths(row, CHARS)),
};
const SERIF = {
  syllable: 0.966,
  widths: [
    [
      '256 308 376 574 550 923 779 196 364x2 478 580 327 346 327 352 557 471 558 557 555 558x2 549 558 562 327x2',
      '580x3 432 912 718 670 691 770 652 629 741 853 405 403 731 625 975 796 767 641 767 715 567 659 797 714 1053',
      '700 687 605 344 352 344 580 563 435 557 638 538 629 547 388 566 663 332 311 607 334 974 661 596 638 607 462',
      '473 367 653 548 838 564 552 498 374 316 374 580 308 550x2 551 550 316 1000 435 821 371 540 580 501 435 342',
      '1000 385x2 435 626 1000 327 435 385 397 540 891 923 891 432 718x6 982 691 652x4 405x4 770 796 767x5 1000 767',
      '797x4 687 657 651 557x6 858 538 547x4 332x4 594 661 596x5 1000 596 653x4 552 631 552 346 563x2 890 232x3 426',
      '425x2 336 327 261 440 324x2 591 385 550x3 507 1089 795 580 327 580 327 645',
    ].join(' '),
    [
      '250 355 447 615 589 966 803 235 400x2 485 603 335 370 335 400 593 466 594 593x2 594x2 588 594 596 335x2',
      '603x3 473 970 746 708 702 789 666 648 757 864 426 428 767 642 1001 815 785 673 785 751 597 695 818 734 1091',
      '726 701 627 372 400 372 603 593 447 585 672 565 658 572 402 596 687 349 335 651 355 1008 685 623 671 640 500',
      '499 393 678 578 874 599 582 517 380 338 380 603 355 589x2 590 589 338 1000 447 837 389 591 603 521 447 358',
      '1000 405x2 447 652 1000 335 447 405 416 591 932 966 932 473 746x6 999 702 666x4 426x4 789 815 785x5 1000 785',
      '818x4 701 685 708 585x6 883 565 572x4 349x4 616 685 623x5 1000 623 678x4 582 667 582 370 593x2 928 245x3 464',
      '461x2 358 335 276 491 357x2 676 405 589x3 570 1137 848 603 335 603 335 692',
    ].join(' '),
  ].map((row) => parseWidths(row, CHARS)),
};

const SYLLABLE = /[\uAC00-\uD7A3\u3131-\u318E]/;
/** Ideographs and symbols that are 1 em wide, as is the box of a symbol the faces lack. */
const FULL_WIDTH = /[\u2010\u2015\u2016\u2020\u2021\u2025-\u2027\u2030\u203B\u2100-\u2112\u2117-\u2121\u2150-\u22C4\u22C6-\u2712\u2714-\u27BF\u3000-\u3029\u3030-\u303F\u3200-\u9FFF\uF900-\uFAFF\uFF01-\uFF60\uFFE0-\uFFE6]/;
const HALF_WIDTH = /[\uFF61-\uFF9F\uFFE8-\uFFEE]/;

/**
 * Advance in em of `char` in a run of `family` in the PDF of a Hangul document,
 * without kerning. `undefined` where the PDF takes another face, such as
 * Helvetica for the Latin of Arial, or the width is not known here.
 */
export function pdfFaceEm(char: string, family: string | undefined, bold: boolean): number | undefined {
  if (!hasHangul(family ?? '') && !NEEDS_CJK_FONT.test(char)) return undefined;
  const { syllable, widths } = isSerifFamily(family ?? '') ? SERIF : SANS;
  if (SYLLABLE.test(char)) return syllable;
  // The PDF has a plain space for the fixed-width one.
  return widths[bold ? 1 : 0].get(/[\u00A0\u2007]/.test(char) ? ' ' : char)
    ?? (FULL_WIDTH.test(char) ? 1 : HALF_WIDTH.test(char) ? 0.5 : undefined);
}
