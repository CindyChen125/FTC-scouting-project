export default defineAppConfig({
  // H5 can hide a page after it becomes active again during a rapid Back.
  animation: false,
  pages: [
    'pages/index/index',
    'pages/scout/index',
    'pages/pit/index',
    'pages/data/index',
    'pages/entry/index',
    'pages/admin/index',
    'pages/platform/index',
    'pages/settings/index',
    'pages/strategy/index'
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#fff',
    navigationBarTitleText: 'FTC Scouting',
    navigationBarTextStyle: 'black'
  }
})
