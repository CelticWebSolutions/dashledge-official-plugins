// A connector for the harness's own tests: saves what the command asks and reports the outcome.
dashledge.onCommand('save', ({key, size, clear}) => {
  try {
    dashledge.storage.set(key, clear ? null : 'x'.repeat(size));
    return {ok: true};
  } catch (e) {
    return {ok: false, error: String(e.message)};
  }
});
