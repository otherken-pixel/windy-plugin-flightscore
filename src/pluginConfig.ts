import type { ExternalPluginConfig } from '@windy/interfaces';

const config: ExternalPluginConfig = {
  name: 'windy-plugin-flightscore',
  version: '0.17.1',
  icon: '✈️',
  title: 'FlightScore Preflight',
  description:
    'GA route weather, runway crosswinds, personal minimums, and one-click FlightScore briefing handoff.',
  author: 'FlightScore',
  repository: 'https://github.com/otherken-pixel/windy-plugin-flightscore',
  desktopUI: 'rhpane',
  mobileUI: 'small',
  routerPath: '/flightscore',
  addToContextmenu: true,
  listenToSingleclick: true,
  private: false,
};

export default config;
