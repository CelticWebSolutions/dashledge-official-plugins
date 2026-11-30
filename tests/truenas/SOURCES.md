# Where these replies come from

None of these files was recorded from a real TrueNAS server: no TrueNAS was at hand when the
plugin was built. Every file was written by hand from TrueNAS's own API definitions for 25.10
(the middleware's `api/v25_10_0/*.py` models on the `stable/goldeye` branch of
https://github.com/truenas/middleware) and the REST API docs that TrueNAS serves at `/api/docs`
(https://www.truenas.com/docs/scale/25.10/api/). Names, serials and hosts are invented.

| File | Route | Shape from |
| --- | --- | --- |
| `system-info.json` | `GET api/v2.0/system/info` | `SystemInfoResult` (api/v25_10_0/system.py) |
| `pools.json` | `GET api/v2.0/pool` | `PoolEntry` (api/v25_10_0/pool.py) |
| `alerts.json` | `GET api/v2.0/alert/list` | `Alert` (api/v25_10_0/alert.py) |
| `reporting.json` | `POST api/v2.0/reporting/netdata_get_data` | `ReportingGetDataResponse` (api/v25_10_0/reporting.py); chart names in plugins/reporting/netdata/graphs.py |
| `disks.json` | `GET api/v2.0/disk?extra.pools=true` | `DiskEntry` (api/v25_10_0/disk.py) |
| `temperatures.json` | `POST api/v2.0/disk/temperatures` | `disk.temperatures` (plugins/disk_/temperature.py) |
| `apps.json` | `GET api/v2.0/app` | `AppEntry` (api/v25_10_0/app.py) |
| `replication.json` | `GET api/v2.0/replication` | `ReplicationEntry` (api/v25_10_0/replication.py) |
| `cloudsync.json` | `GET api/v2.0/cloudsync` | `CloudSyncEntry` (api/v25_10_0/cloud_sync.py) |

Dates are `{"$date": milliseconds}`, as TrueNAS's JSON encoder writes them. The `legend` of the
`cpu` and `memory` charts (`["time", "cpu", …]` and `["time", "available"]`) is the least
certain part: it comes from netdata's dimension names, not a typed model. Re-record these from
a real TrueNAS 25.10 with a read-only API key before release.
