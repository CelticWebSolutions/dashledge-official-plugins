// Which group a disk belongs to: array data, array parity, pools or other devices. connector.js
// has the same rule; tests/unraid.test.mjs checks they agree.
function assignment(d){
  if(/^disk\d+$/i.test(d.name))return 'Array data';
  if(/^parity\d*$/i.test(d.name))return 'Array parity';
  if(d.role==='cache'||d.role==='pool'||(d.device && /^\/mnt\/[^/]+$/.test(d.mount_point||'')&&!['/mnt/user','/mnt/user0','/mnt/disks','/mnt/remotes'].includes(d.mount_point)))return 'Pool devices';
  return 'Other devices';
}
globalThis.unraidAssignment=assignment;
