# Where these replies come from

None of these files were recorded from a real server. No Speedtest Tracker answered on the
network the plugin was built on, and no API token was created for it. Every file was written
from Speedtest Tracker's source at v1.15.2 and its API docs
(https://docs.speedtest-tracker.dev/api/authorization), by
`scripts/speedtest-tracker/make-fixtures.mjs`. The values are invented. The IPs come from the
documentation ranges (192.0.2.0/24, 198.51.100.0/24), and the hosts are example names.

| File | Written from |
|---|---|
| `results-history.json` | `GET api/v1/results`: `app/Http/Resources/V1/ResultResource.php`, wrapped in Laravel's paginated resource collection (`data`, `links`, `meta`). Each `data` blob follows Ookla's JSON as in `database/factories/ResultFactory.php`, and each `benchmarks` follows `app/Jobs/Ookla/BenchmarkSpeedtestJob.php`. A week of hourly results, newest first, with two failed tests, an evening dip and a slow upload. |
| `results-latest.json` | The same route with `page[size]=1`: the newest result alone. |
| `results-latest-failed.json` | A failed newest result. `download`/`upload` are null, the `*_bits*` keys are absent (`$this->when`), and `data` is Ookla's error log line (`ResultFactory.php`'s failure branch). |
| `results-latest-running.json` | A newest result with `status: running` (`app/Enums/ResultStatus.php`). |
| `results-empty.json` | The list with no results yet. |
| `stats.json` | `GET api/v1/stats`, the connection Test: `app/Http/Resources/V1/StatResource.php` through `ApiController::sendResponse`. |
| `run-created.json` | `POST api/v1/speedtests/run` → 201: `app/Http/Controllers/Api/V1/SpeedtestController.php`. |
| `run-forbidden.json`, `results-forbidden.json` | The 403 bodies those controllers send when the token lacks `speedtests:run` or `results:read`. |
| `unauthenticated.json` | Laravel Sanctum's 401 body for a missing or wrong token. |

To re-record from a real server, read `api/v1/results?sort=-created_at&page[size]=500` with a
Read results token. Then replace `data[].data.interface`, `isp`, `server.ip`, `server.host` and
`result.url` before committing.
