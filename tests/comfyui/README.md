# ComfyUI test replies

Recorded with `COMFYUI=http://… bash scripts/record-comfyui.sh` from ComfyUI 0.47.3 on Apple silicon (macOS 27.2) with the Dashledge observer installed. The script keeps each job's node types, statuses and output names, and strips prompts, workflow inputs, file paths, client ids and the server's command line.

| File | Route |
| --- | --- |
| `system_stats.json` | `system_stats` |
| `queue.json` | `queue`, idle |
| `history.json` | `history?max_items=8`: images, video and latents |
| `device.json` | `dashledge/device`, from the observer |
| `helper-health.json` | Host Helper `v1/health` |
| `helper-gpu-apple.json` | Host Helper `v1/gpu` on an Apple M5 Max |
| `helper-system-apple.json` | Host Helper `v1/system`, its host name replaced with `Studio` |
| `helper-gpu-nvidia.json` | Host Helper `v1/gpu` in the helper's API 1 shape, filled from a real `nvidia-smi` reading of an RTX 5080 under load; no NVIDIA machine ran the helper |

The helper replies came from a current build of Host Helper run on a spare port with its own data folder, paired for the recording and removed after.
