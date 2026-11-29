import { Redirect } from 'expo-router';
import Constants from 'expo-constants';
import { useApp } from '../src/store';

export default function Index() {
  const welcomed = useApp((s) => s.welcomed);
  // The iOS demo rings on a fresh launch. Returning from other screens never visits this route.
  if (Constants.expoConfig?.extra?.simulatorCall) {
    return <Redirect href={{ pathname: '/incoming', params: { intro: '1' } }} />;
  }
  return <Redirect href={welcomed ? '/home' : '/welcome'} />;
}
