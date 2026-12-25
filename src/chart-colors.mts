const channels = [1, 3, 5];

export function opaqueColor(color: string, background = '#000000'): string {
  if (color.length === 7) return color;
  const opacity = parseInt(color.slice(7, 9), 16) / 255;
  return '#' + channels.map(index => {
    const front = parseInt(color.slice(index, index + 2), 16);
    const back = parseInt(background.slice(index, index + 2), 16);
    return Math.round(front * opacity + back * (1 - opacity)).toString(16).padStart(2, '0');
  }).join('');
}

export function quoteTextColor(background: string): string {
  const [red, green, blue] = channels.map(index => {
    const channel = parseInt(background.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return blackContrast >= whiteContrast ? '#000000' : '#ffffff';
}
