/**
 * Raster screenshots on the marketing homepage.
 *
 * Every shot ships in light and dark, each at 1x and 2x as WebP. Vite hashes
 * the imports, so a re-captured file busts the cache on its own. The width
 * and height are the 1x pixel size; the <Shot> primitive renders them as the
 * image attributes so the frame reserves its box before the file arrives.
 */

import chatBesideLight1280 from "./chat-beside-light-1280.webp";
import chatBesideLight2560 from "./chat-beside-light-2560.webp";
import chatBesideDark1280 from "./chat-beside-dark-1280.webp";
import chatBesideDark2560 from "./chat-beside-dark-2560.webp";
import chatChannelLight1280 from "./chat-channel-light-1280.webp";
import chatChannelLight2560 from "./chat-channel-light-2560.webp";
import chatChannelDark1280 from "./chat-channel-dark-1280.webp";
import chatChannelDark2560 from "./chat-channel-dark-2560.webp";
import chatBotLight1280 from "./chat-bot-light-1280.webp";
import chatBotLight2560 from "./chat-bot-light-2560.webp";
import chatBotDark1280 from "./chat-bot-dark-1280.webp";
import chatBotDark2560 from "./chat-bot-dark-2560.webp";
import iosIphoneLight600 from "./ios-iphone-light-600.webp";
import iosIphoneLight1200 from "./ios-iphone-light-1200.webp";
import iosIphoneDark600 from "./ios-iphone-dark-600.webp";
import iosIphoneDark1200 from "./ios-iphone-dark-1200.webp";
import iosIpadLight1100 from "./ios-ipad-light-1100.webp";
import iosIpadLight2200 from "./ios-ipad-light-2200.webp";
import iosIpadDark1100 from "./ios-ipad-dark-1100.webp";
import iosIpadDark2200 from "./ios-ipad-dark-2200.webp";

export type Shot = {
  /** WebP `srcset` for the light theme (1x and 2x widths). */
  light: string;
  /** WebP `srcset` for the dark theme (1x and 2x widths). */
  dark: string;
  /** Pixel width of the 1x file. */
  width: number;
  /** Pixel height of the 1x file. */
  height: number;
};

function srcset(oneX: string, twoX: string, width: number): string {
  return `${oneX} ${width}w, ${twoX} ${width * 2}w`;
}

export type ChatScene = "beside" | "channel" | "bot";

export const chatShots: Record<ChatScene, Shot> = {
  beside: {
    light: srcset(chatBesideLight1280, chatBesideLight2560, 1280),
    dark: srcset(chatBesideDark1280, chatBesideDark2560, 1280),
    width: 1280,
    height: 800,
  },
  channel: {
    light: srcset(chatChannelLight1280, chatChannelLight2560, 1280),
    dark: srcset(chatChannelDark1280, chatChannelDark2560, 1280),
    width: 1280,
    height: 800,
  },
  bot: {
    light: srcset(chatBotLight1280, chatBotLight2560, 1280),
    dark: srcset(chatBotDark1280, chatBotDark2560, 1280),
    width: 1280,
    height: 800,
  },
};

export const deviceShots: { iphone: Shot; ipad: Shot } = {
  iphone: {
    light: srcset(iosIphoneLight600, iosIphoneLight1200, 600),
    dark: srcset(iosIphoneDark600, iosIphoneDark1200, 600),
    width: 600,
    height: 1305,
  },
  ipad: {
    light: srcset(iosIpadLight1100, iosIpadLight2200, 1100),
    dark: srcset(iosIpadDark1100, iosIpadDark2200, 1100),
    width: 1100,
    height: 759,
  },
};
