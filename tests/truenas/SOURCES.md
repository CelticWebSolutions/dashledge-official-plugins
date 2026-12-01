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
| `temperatures.json` | `POST api/v2.0/disk/temperatures` with `{}` | `disk.temperatures` (plugins/disk_/temperature.py). 24.10 and 25.04 take `names` and `options`, 25.10 `name` and `include_thresholds` (`DiskTemperaturesArgs`, api/v25_10_0/disk.py); every one defaults, so the widget sends an empty body. |
| `datasets.json` | `GET api/v2.0/pool/dataset/id/<pool>?extra.retrieve_children=false&extra.properties=["used","available"]` | One reply per pool, keyed by name. `PoolDatasetEntry` and `PoolDatasetEntryProperty` (api/v25_10_0/pool_dataset.py): `used` and `available` are ZFS properties, `{parsed, rawvalue, value, source}`. The `extra.` query options are how restful.py passes `query-options.extra`; `retrieve_children` and `properties` are `pool.dataset.query`'s (plugins/pool_/dataset.py, 24.10). Which other keys come back with `properties` narrowed is a guess. |
| `reporting-24.10.json` | `POST api/v2.0/reporting/netdata_get_data` on 24.10 | 24.10's graph plugins (plugins/reporting/netdata/graphs.py on `release/24.10.2`): `cpu` reads netdata's `system.cpu` with `dimensions=system\|user\|idle\|softirq\|nice\|iowait`, `memory` reads `system.ram` in MiB. The legends follow netdata's dimension names and order for those charts (free, used, cached, buffers); values are invented. |
| `apps.json` | `GET api/v2.0/app` | `AppEntry` (api/v25_10_0/app.py) |
| `replication.json` | `GET api/v2.0/replication` | `ReplicationEntry` (api/v25_10_0/replication.py) |
| `cloudsync.json` | `GET api/v2.0/cloudsync` | `CloudSyncEntry` (api/v25_10_0/cloud_sync.py) |

Dates are `{"$date": milliseconds}`, as TrueNAS's JSON encoder writes them. The alert class
the view marks, `RESTAPIUsage`, is `RESTAPIUsageAlertClass` in alert/source/rest.py on
`release/25.10.2`: `AlertClassMeta` in alert/base.py names each class without its `AlertClass`
suffix, and plugins/alert.py sends that name as `klass`. The `legend` of the
`cpu` and `memory` charts (`["time", "cpu", …]` and `["time", "available"]`) is the least
certain part: it comes from netdata's dimension names, not a typed model. The same goes for
`reporting-24.10.json`. Re-record these from a real TrueNAS 24.10 and 25.10 with a read-only API
key before release.
