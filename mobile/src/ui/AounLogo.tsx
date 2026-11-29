import { Image } from 'react-native';

const artwork = {
  dark: require('../../assets/aoun-white.png'),
  light: require('../../assets/aoun-blue.png'),
};

export function AounLogo({ background, width }: { background: keyof typeof artwork; width: number }) {
  return <Image source={artwork[background]} resizeMode="contain" accessible={false}
    style={{ width, height: width * 0.365 }} />;
}
