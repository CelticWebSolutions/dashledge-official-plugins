// The harness's own test connector: one search through dashledge.musicService.
dashledge.onCommand('search', ({method = 'search', args = {id: 'tracks', term: 'jazz'}, service = 12, household = 'Sonos_H'} = {}) =>
  dashledge.musicService(service, method, args, {household}));
