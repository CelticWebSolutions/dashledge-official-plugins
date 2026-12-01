# Where these replies come from

**None of these files is recorded from a real Synology.** No NAS was at hand when the plugin was written, so every reply was written by hand from published documentation and from the field names open-source DSM clients read. Re-record them from a DSM 7 NAS before release (strip the serial numbers, IP addresses and the server name), and fix the connector wherever a real reply differs.

| File | API | Written from |
|---|---|---|
| `api-info.json` | `SYNO.API.Info` `query` | The reply shape in Synology's [DSM Login Web API Guide](https://global.download.synology.com/download/Document/Software/DeveloperGuide/Os/DSM/All/enu/DSM_Login_Web_API_Guide_enu.pdf) (April 2023), chapter 3. The versions are guesses. |
| `error-*.json` | Any API | The guide's *Common Error Codes* table (102 API missing, 105 no permission, 119 invalid session). |
| `utilization.json` | `SYNO.Core.System.Utilization` `get` | The fields [py-synologydsm-api](https://github.com/mib1185/py-synologydsm-api) reads in `src/synology_dsm/api/core/utilization.py` (`cpu.*_load`, `memory.real_usage`, `memory.total_real` in KB, `network[device=total].rx/tx`), and the bytes-per-second unit Home Assistant's `synology_dsm/sensor.py` gives the network speeds. The `disk`, `lun` and `space` blocks are illustrative. |
| `storage.json` | `SYNO.Storage.CGI.Storage` `load_info` | The fields py-synologydsm-api reads in `src/synology_dsm/api/storage/storage.py` (`volumes[].id/status/device_type/fs_type/size.total/used` as strings, `storagePools[].disks`, `disks[].name/model/temp/status/smart_status/exceed_bad_sector_thr/below_remain_life_thr/size_total`). `vol_path`, `pool_path`, `longName`, `remain_life` and the `env` block are from memory of DSM 7's Storage Manager replies and are the least certain. Serial numbers are left out. |
| `dsm-info.json` | `SYNO.DSM.Info` `getinfo` | py-synologydsm-api's DSM 7 fixture `tests/api_data/dsm_7/dsm/const_7_dsm_info.py`, with the serial removed and the version, uptime and time changed. |
| `system-network.json` | `SYNO.Core.System` `info`, `type=network` | `get_network_info` in [N4S4/synology-api](https://github.com/N4S4/synology-api) `synology_api/core_sys_info.py`; the `server_name` field is the one the plugin uses. Addresses are from the 192.0.2.0/24 documentation range. |
| `upgrade-available.json`, `upgrade-none.json` | `SYNO.Core.Upgrade.Server` `check` | py-synologydsm-api's DSM 7 fixture `tests/api_data/dsm_7/core/const_7_core_upgrade.py`, with the version changed. |

`remain_life` as `{trustable, value}`, which DSM 7.2 may send, isn't in any file: the test builds it in code from `storage.json`'s SSD row. Neither shape has been seen from a real NAS.

The session-refused-at-start case reuses `error-119-session.json` for every API; DSM's real reply when its CSRF protection refuses a cookie-only session hasn't been recorded.

Sign-in itself (`SYNO.API.Auth` `login` with `format=cookie`, which sets the `id` cookie) is done by Dashledge, not the connector, so it has no reply here. Its fields follow the guide's chapter 3.
