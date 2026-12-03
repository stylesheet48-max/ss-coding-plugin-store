// Self-contained SS Coding brand mark for plugin badges and OG cards.
const paths = `<path d="M52,32 C52,25 46,20 39,20 L31,20 C24,20 18,25 18,32 C18,39 24,43 32,45 L42,48 C48,50 52,54 52,61 C52,69 45,74 37,74 L25,74 C21,74 18,71 18,68 C18,65 21,62 25,62 L37,62 C40,62 42,60 42,58 C42,55 40,54 35,53 L25,50 C19,48 15,43 15,35 C15,24 23,16 33,16 L41,16 C51,16 58,23 58,32 C58,35 55,37 52,35 Z" fill="#2563EB"/><path d="M56,42 C56,35 62,30 69,30 L77,30 C84,30 90,35 90,42 C90,49 84,53 76,55 L66,58 C60,60 56,64 56,71 C56,79 63,84 71,84 L83,84 C87,84 90,81 90,78 C90,75 87,72 83,72 L71,72 C68,72 66,70 66,68 C66,65 68,64 73,63 L83,60 C89,58 93,53 93,45 C93,34 85,26 75,26 L67,26 C57,26 50,33 50,42 C50,45 53,47 56,45 Z" fill="#0EA5E9"/>`;

function acodeLogo(x, y, width, height, opacity = 1) {
  return `<svg xmlns="http://www.w3.org/2000/svg" x="${x}" y="${y}" width="${width}" height="${height}" viewBox="10 10 88 80" opacity="${opacity}" aria-hidden="true">${paths}</svg>`;
}

module.exports = { acodeLogo, ssCodingLogo: acodeLogo };
