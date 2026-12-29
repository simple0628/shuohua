export const IPC = {
  SETTINGS_GET: 'shuohua:settings:get',
  SETTINGS_SAVE: 'shuohua:settings:save',
  HISTORY_LIST: 'shuohua:history:list',
  HISTORY_CLEAR: 'shuohua:history:clear',
  HISTORY_DELETE: 'shuohua:history:delete',
  STATUS_GET: 'shuohua:status:get',
  PERMISSION_OPEN_ACCESSIBILITY: 'shuohua:permission:open-accessibility',
  PERMISSION_REQUEST_MIC: 'shuohua:permission:request-mic',
  SESSION_START: 'shuohua:session:start',
  SESSION_STOP: 'shuohua:session:stop',
  SESSION_CANCEL: 'shuohua:session:cancel',
  TEST_POLISH: 'shuohua:test:polish',
  CLIPBOARD_COPY: 'shuohua:clipboard:copy',

  // Renderer (floating) -> Main audio streaming
  AUDIO_CHUNK: 'shuohua:audio:chunk',
  AUDIO_LEVEL: 'shuohua:audio:level',
  AUDIO_CAPTURE_ERROR: 'shuohua:audio:error',

  // Main -> Renderer push events
  FLOATING_STATE: 'shuohua:floating:state',
  AUDIO_COMMAND: 'shuohua:audio:command',
  HISTORY_UPDATED: 'shuohua:history:updated',
  STATUS_UPDATED: 'shuohua:status:updated',
} as const;
