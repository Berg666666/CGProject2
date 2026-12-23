# 3D 魔方 · 自动还原（三阶 / 四阶 / 五阶）

浏览器里的 3D 魔方：PBR/IBL 光照、光照预设、拖拽转层、三套自研求解器（层先法 / 两阶段 / 降阶法，四/五阶降阶法支持层先或两阶段收尾）、逐帧回放与三阶/四阶/五阶多解法同屏对比。

**在线体验（GitHub Pages）**：<https://berg666666.github.io/CGProject2/>  
四阶 / 五阶直达：<https://berg666666.github.io/CGProject2/?size=4> · <https://berg666666.github.io/CGProject2/?size=5>

![主界面](docs/Screenshot/screenshot-main.webp)

## 演示成片与配套材料

- [项目演示.mp4](项目演示.mp4)：最终成片，**3 分 48.76 秒 · 1920×1080 · 60 fps · H.264 + AAC 立体声**。含中文神经合成旁白、烧录字幕、章节卡、求解器数据图卡、后处理 A/B 对比、渲染分解与验证体系，并补录了真实鼠标悬停亮层、拖拽转层和视角环绕。
- [项目演示成片-旁白字幕.srt](docs/视频脚本/项目演示成片-旁白字幕.srt)：可独立加载或修改的逐句字幕。
- [项目演示成片-旁白稿.md](docs/视频脚本/项目演示成片-旁白稿.md)：完整旁白文案与分镜时间。
- [项目演示成片-封面.png](docs/视频脚本/项目演示成片-封面.png)：成片封面。

> 成片以原录屏为素材重新剪辑，其中交互章节为当前版本应用的硬件加速实录；旁白只包含中文讲解，没有背景音乐。报告第 10.4 节已同步为以上实际文件与规格。

## 特点

- **三阶 / 四阶 / 五阶多模式**：页面顶部切换 `三阶 3×3`、`四阶 4×4`（`?size=4`）与 `五阶 5×5`（`?size=5`）。在线版：<https://berg666666.github.io/CGProject2/>。四阶与五阶均为自研降阶法求解（中心块 → 棱块配对 → 三阶 Kociemba 收尾，四阶另含 OLL/PLL 奇偶修正），四/五阶两阶段收尾平均约 159 / 294 步，层先收尾约 262 / 397 步；支持拖拽转外层 / 内层（缝隙按最近可见面选面）、悬停高亮候选切片、键盘切换外层 / 内层 / 双层、WCA 风格打乱、烘焙 AO 与渲染一致性自检。
- **三阶两套求解器**：层先法（约 123 步，人类解法）与 Kociemba 两阶段（约 20 步），均从零实现，不依赖任何魔方库；四/五阶使用自研降阶法求解器。
- **多还原方法对比与选择**：三阶对比层先法（约 123 步）与两阶段（约 20 步）；四/五阶降阶法支持「层先收尾」与「两阶段收尾」两种方法，可在底部「收尾」下拉选择，或按 `X` 并排对比（同一打乱、两只独立魔方、左右分屏同步回放）；对比中可随时点 `跳到结束` 立即查看两侧还原态。
- **拖拽转层**：左键拖拽贴纸转动该层，右键拖拽旋转视角，完全基于射线拾取与几何推导。就近优先选面：拖在贴纸缝隙（黑色本体）上也照样转对应那一面，而不是穿到背面去。
- **悬停高亮**：指针停在贴纸上，这一拖会转的**整层**亮起蓝色描边并轻微呼吸（三阶为对应面层；四/五阶为横 / 纵两个候选切片；五阶固定中心则点亮外层）。`onBeforeCompile` 注入描边、正面掩码与呼吸，贴纸材质共用一份 program。
- **阴影与自遮挡**：PCSS 接触硬化阴影（遮挡体搜索 + 半影随遮挡距离变宽 + Vogel 圆盘滤波，注入在 `shadowmap_pars_fragment`）；26 块之间的缝隙用按块烘焙的顶点 AO 压暗（半球射线积分 + 圆角盒 SDF，只在间接光项相乘）；贴纸各向异性高光。三处都是自写 GLSL，且都有像素级自检。
- **HDR 后处理管线**：场景先渲染到半浮点 HDR 离屏目标（线性空间、不做色调映射），再依次做 **屏幕空间环境光遮蔽（SSAO，半分辨率法线/深度预通道 + 深度感知模糊，只乘间接光项）→ Bloom（亮部阈值 + 可分离高斯模糊 + 两级降采样）→ ACES 色调映射 + sRGB 合成 → FXAA**；桌面另有一面**平面反射**（镜像相机 + 斜裁剪面，半分辨率 HDR 目标，菲涅尔加权）。背景由合成通道单独采样、不经过 ACES，桌面 `alphaMap` 淡出区也保持与直接输出一致的 sRGB 观感。全部自写 GLSL，支持 `?post=off` 或按项开关（`?post=ao,bloom`），渲染分解里新增「无后处理」档做 A/B 对比，`?check` 对每个效果做像素差分断言（含桌面淡出区背景一致性断言）；低帧率时优先关闭 Bloom / AO / 反射，再降像素比。
- **帧率 HUD 与自适应画质**：左上角常驻 `60 fps · 16.7 ms · 216 draws`（三阶静止、HDR 后处理全开；四阶 392 / 五阶 623，`?post=off` 时回到 82 / 154 / 250），包含每帧绘制调用数与窗口内最慢一帧；参考机（RTX 4050 Laptop）三/四/五阶全开实测均稳定 60 fps。阴影贴图只在几何变化时重绘；持续低于 40 fps 时依次关闭 Bloom → SSAO → 桌面反射，再把像素比逐级降到 1（`?quality=off` 可关闭）。
- **健壮性**：WebGL2 初始化失败时给出可读提示；运行中丢失/恢复 WebGL 上下文会暂停并恢复渲染循环；Worker 协议类型由客户端与 Worker 共用一份定义（`src/worker/protocol.ts`）。
- **回放控制**：`⏮ ‹ ▶/⏸ › ⏭` 加键盘单步；解完之后时间轴不消失，步骤条按算法阶段着色（层先法 7 段、两阶段「进入 G1 / G1 内收尾」）；回放中手动转层即接管，剩余步骤立刻丢弃。
- **渲染分解**：一键切换「无后处理 / 仅直接光 / 仅 IBL / 无阴影 / 法线」，把最终画面拆成渲染方程的每一项；分解模式自动绕过 HDR 后处理管线，保证每一项都可精确对照。
- **状态可导入、可分享**：粘贴 54/96/150 位面片串即可载入状态（三阶含角块朝向、棱块朝向、置换奇偶性三重校验；四/五阶校验长度、颜色计数、固定中心与角块朝向），状态同步到 `#state=…`，一键复制链接即可把当前局面分享给别人。
- **光照预设**：右下角「光照」可在影棚 / 暖阳 / 冷夜之间切换，切换的是 PMREM 环境贴图旋转方向与灯组配色（`?light=warm|cool` 可直接进入）。
- **可视化打磨**：IBL 环境光 + PBR clearcoat 材质 + 软阴影 + 悬浮投影在虚拟桌面 + 爆炸视图 + 视角预设；爆炸时逐块烘焙的缝隙 AO 会随分离淡出，合拢时恢复。

| 双解法对比 | 爆炸视图 |
|---|---|
| ![对比](docs/Screenshot/screenshot-compare.webp) | ![爆炸](docs/Screenshot/screenshot-explode.webp) |

指针停在任意贴纸上时，**这一拖会转的那一整层**会亮起蓝色描边（自写 GLSL 注入），并在左上角给出实时帧率与绘制调用：

![悬停高亮](docs/Screenshot/screenshot-hover.webp)

四阶 / 五阶模式与渲染分解（仅直接光 / 仅 IBL / 无阴影 / 法线）：

| 四阶 4×4 | 五阶 5×5 |
|---|---|
| ![四阶](docs/Screenshot/screenshot-4x4.webp) | ![五阶](docs/Screenshot/screenshot-5x5.webp) |

![渲染分解](docs/Screenshot/screenshot-decompose.webp)

HDR 后处理管线开关对比（左：`?post=off`；右：AO + Bloom + FXAA + 桌面平面反射全开）：

![后处理对比](docs/Screenshot/screenshot-postfx.webp)

> 自检实测记录：[docs/check-results.txt](docs/check-results.txt)（`npm run check:all` 的 typecheck / 三阶+四阶+五阶逻辑自检 / 短压测 / build 结果，以及 `?check` / `?size=4&check` / `?size=5&check` 浏览器渲染自检输出）；求解器评测归档：[docs/evaluation-3x3.txt](docs/evaluation-3x3.txt)（`npm run evaluate -- 800`）、[docs/evaluation-4x4.txt](docs/evaluation-4x4.txt)（`npm run evaluate4 -- 100`）、[docs/evaluation-5x5.txt](docs/evaluation-5x5.txt)（`npm run evaluate5 -- 100`）完整输出。

## 快速开始

Windows 下可直接双击仓库根目录的 `start.cmd`：缺少依赖时会自动 `npm ci`，随后启动开发服务器并打开浏览器。

```bash
cd rubik
npm install
npm start          # 启动并自动打开 http://127.0.0.1:5173
npm run dev        # 只启动，不自动开浏览器
npm run build      # 类型检查 + 生产构建
npm run typecheck  # 只跑类型检查（含 research/ 脚本）
npm run check      # 逻辑自检（三阶 + 四阶 + 五阶，不依赖浏览器）
npm run check4     # 只跑四阶逻辑自检
npm run check5     # 只跑五阶逻辑自检
npm run stress     # 三阶深打乱压测：200 步打乱同时跑两套求解器并回放校验
npm run stress4    # 四阶深打乱压测
npm run stress5    # 五阶深打乱压测
npm run evaluate   # 三阶求解器批量评测，输出 markdown 表 + JSON（失败/越界断言退出码非零）
npm run evaluate4  # 四阶求解器批量评测（默认同时测两种收尾），输出 markdown 表 + JSON
npm run evaluate5  # 五阶求解器批量评测（默认 100 样本、两种收尾），输出 markdown 表 + JSON
npm run check:browser  # 无头浏览器跑三套 ?check 渲染自检（自动回退到本机 Edge/Chrome）
npm run check:interactions  # 无头浏览器交互冒烟：三阶/四阶/五阶的打乱→求解→对比→导入→窄屏→上下文丢失恢复
npm run setup:browser      # 安装 Playwright 自带 Chromium（可选）
npm run check:all          # typecheck + check + 短压测 + build 一键回归
```

> 浏览器自检默认使用 Playwright 自带 Chromium；若未安装（只跑过 `npm ci`），会自动尝试本机 Edge / Chrome，三者都不可用时给出修复命令（`npm run setup:browser` 或设置 `PLAYWRIGHT_CHANNEL=msedge`）。Windows PowerShell 若禁止执行 `npm.ps1`，请改用 `npm.cmd` 或直接双击 `start.cmd`，详见 [常见问题](#常见问题)。

需要 Node.js 22.6+（自检脚本使用 `--experimental-strip-types`，已写进 `engines`）。评测用固定种子（默认 `539365921`），`npm run evaluate -- 800 --seed 42` 可换一组同样可复现的样本。

推送到 `main` 由 GitHub Actions 跑 `typecheck → check → stress(40) → stress4(20) → stress5(10) → build`，并行跑一个无头 Chromium 的 `render-check` job（先跑 `check:browser`：`?check` / `?size=4&check` / `?size=5&check` 渲染自检；再跑 `check:interactions`：真实 UI 交互冒烟与 WebGL 上下文丢失/恢复），两者都通过后把构建产物发布到 GitHub Pages：<https://berg666666.github.io/CGProject2/>（`vite.config.ts` 的 `GITHUB_PAGES` 切换 `/<repo>/` base；私有仓库自动跳过部署）。

## 操作

| 输入 | 作用 |
|---|---|
| 左键拖拽魔方 | 转动被抓住的那一层（四/五阶可转外层、内层或双层） |
| 右键拖拽 | 旋转视角 |
| 滚轮 | 缩放 |
| `Q` `E` `W` `A` `S` `D` | 顺时针转层（`Q` 下 `E` 上 `W` 前 `A` 左 `S` 后 `D` 右） |
| `Shift` + 面键 | 逆时针转 90°；连按两次同一面键 = 180° |
| `1` / `2` / `3` | 四/五阶：面键作用层切换为 外层 / 内层 / 双层 |
| `R` / `F` | 打乱 / 复位 |
| `空格` | 播放 / 暂停 |
| `←` `→` | 回放单步 |
| `PgUp` `PgDn` | 回放 ±10 步 |
| `Home` `End` | 跳到回放开头 / 还原状态 |
| `↑` `↓` | 回放速度 |
| `Enter` | 求解并回放 |
| `V` | 切换视角（等轴 → 正面 → 俯视） |
| `B` | 爆炸视图 |
| `X` | 多解法同屏对比（三阶：层先法 vs 两阶段；四/五阶：降阶 + 层先收尾 vs 降阶 + 两阶段收尾） |
| `Esc` | 取消求解 / 关闭导入弹窗 / 退出对比 / 暂停回放 |
| `?` | 收起 / 展开快捷键卡片 |

### 地址栏参数

| 参数 | 作用 |
|---|---|
| `?size=3` / `?size=4` / `?size=5` | 选择三阶 / 四阶 / 五阶模式（默认三阶） |
| `?light=studio` / `?light=warm` / `?light=cool` | 首次加载时选中影棚 / 暖阳 / 冷夜光照预设 |
| `#state=<面片串>` | 直接恢复局面：三阶 54 位、四阶 96 位、五阶 150 位 `URFDLB` 面片串；`复制链接` 会生成此格式 |
| `?shadow=pcss` / `?shadow=pcf` / `?shadow=soft` | 阴影技术：原始深度 PCSS（默认）/ 比较式 PCSS / 内置 PCF（仅开发调试） |
| `?nopcss` | `?shadow=soft` 的旧写法，关闭 PCSS 补丁做 A/B 对比（仅开发调试） |
| `?post=off` / `?post=ao,bloom,fxaa,reflection` | 关闭 HDR 后处理管线，或只保留其中若干项（缺省全部开启） |
| `?quality=off` | 关闭低帧率时的自适应像素比降级 |
| `?check` | 开发模式下运行渲染自检：三阶 `?check`、四阶 `?size=4&check`、五阶 `?size=5&check` |

切换三 / 四 / 五阶时，地址里的 `light` / `post` / `shadow`（以及旧别名 `nopcss`）会自动带到新模式的链接上，方便保留 A/B 对比条件。

## 实测数据

800 个随机 20 步打乱（`npm run evaluate -- 800`，种子 `539365921`，带 `--seed` 可复现）：

| 指标 | 层先法 | 两阶段 |
|---|---|---|
| 平均步数 | 122.3 | **20.06** |
| 最短 / 中位 / 最长 | 69 / 123 / 167 | 18 / 20 / 22 |
| 平均耗时 | 3.15 ms | 149 ms |
| p50 / p95 / p99 | 1.59 / 12.24 / 17.80 ms | 29.0 / 613.2 / 796.9 ms |
| ≤20 步占比 | — | **85.0%**（≤21 步 99.5%） |
| 平均搜索节点 | — | 125k |

> 步数、占比与节点数由种子完全决定；耗时取自归档文件 [docs/evaluation-3x3.txt](docs/evaluation-3x3.txt) 的那次运行（Node 22.14 / i7-14650HX），随机器和后台负载波动（两阶段平均耗时可落在 100–170 ms 区间）。

四阶 / 五阶降阶法评测（同为固定种子 `539365921`，完整输出见归档文件；默认一次评测两种三阶收尾方式）：

| 阶数 | 收尾方式 | 命令 | 样本 | 平均 / 最长步数 | p95 / p99 步数 | 平均耗时 | 失败 |
|---|---|---|---|---|---|---|---|
| 四阶 | 两阶段收尾 | `npm run evaluate4 -- 100` | 100 个 40 步打乱 | 158.8 / 187 | 178 / 187 | 136 ms | 0 |
| 四阶 | 层先收尾 | `npm run evaluate4 -- 100 --finish layer` | 100 个 40 步打乱 | 261.9 / 303 | 290 / 303 | 14 ms | 0 |
| 五阶 | 两阶段收尾 | `npm run evaluate5 -- 100` | 100 个 60 步打乱 | 294.4 / 328 | 320 / 328 | 278 ms | 0 |
| 五阶 | 层先收尾 | `npm run evaluate5 -- 100 --finish layer` | 100 个 60 步打乱 | 396.5 / 442 | 430 / 442 | 30 ms | 0 |

四/五阶评测均带回归阈值断言（平均步数与最长步数上限），失败、回放不一致或超界时退出码非零。

剪枝表合计 8.5 MB，归档三阶评测中构建约 0.81 s（浏览器自检约 1.1 s，随负载波动），跑在 Web Worker 里，不阻塞主线程渲染与交互。

## 目录

```
.
├─ rubik/                 应用源码与文档（见 rubik/README.md）
│  ├─ src/
│  │  ├─ cube/            三阶状态、面片编解码与合法性、几何、转动动画、拖拽求解、分层化简
│  │  ├─ cube4/           四阶薄封装（状态 / 视图 / 动画器继承 cubeN，其余为转接别名与 4×4 常量）
│  │  ├─ cubeN/           通用 N×N 状态 / 视图 / 拖拽 / AO 与 codecN 面片编解码
│  │  ├─ solver/          层先法 + Kociemba 两阶段
│  │  ├─ solver4/         四阶降阶法（中心 → 棱配对 → 奇偶修正 → 三阶收尾）
│  │  ├─ solverN/         五阶降阶法（T/X 中心 → 棱配对 → 三阶收尾）
│  │  ├─ solverCommon/    四/五阶共用的三元组/双三循环 setup 表核心
│  │  ├─ scene/           渲染器、光照与预设、PCSS、后处理（SSAO/Bloom/FXAA/反射）、烘焙 AO、悬停高亮、相机、渲染分解、自适应画质
│  │  ├─ app/             打乱、输入、拖拽、通用对比模式（compare）、Worker 客户端、
│  │  │                   cubeShell（三/四/五阶共用回放与界面外壳）、nativeMode（四/五阶共用装配）
│  │  ├─ dev/             仅开发模式动态加载的渲染自检桥接
│  │  ├─ worker/          三/四/五阶求解 Worker 与共用协议类型（protocol.ts）
│  │  └─ ui/              面板、回放控制与阶段着色、剪贴板工具
│  └─ research/           逻辑自检（verify/verify4/verify5）、渲染自检、评测与压测脚本
└─ docs/                  截图与自检/评测实测记录
```

## 设计要点

- **整数状态**：方块位置恒在 `{-1,0,1}³`，朝向是元素只为 `-1/0/1` 的正交矩阵。转动即矩阵乘，动画结束后强制吸附回整数网格，浮点误差不会累积。
- **求解器与渲染器共用一套移动表**：紧凑状态 `FastCube` 的移动表由 `CubeState` 推导，两侧不可能对"一步转动做了什么"产生分歧。
- **多方法选择与对比**：三阶在「解法」下拉选择层先法 / 两阶段；四/五阶共用同一降阶流程，在「收尾」下拉选择层先收尾 / 两阶段收尾，`X` 对比模式由通用 `Comparison` 驱动两套独立的同阶魔方与动画器。
- **一份分层魔方实现**：四/五阶的状态、视图、动画器、拖拽切片与烘焙 AO 都走 `cubeN/` 的通用实现，`cube4/` 只保留 `Cube4State`、`Cube4View`、`TurnAnimator4` 等薄子类、转接别名与求解器使用的 4×4 常量（`verify4.ts` 的 lockstep 测试保证 `Cube4State` 与 `CubeNState(4)` 一致）。
- **单一外壳，多阶注入**：回放状态机、时间轴、碰撞/接管规则、状态链接、导入弹窗、对比镜头与渲染循环只在 `app/cubeShell.ts` 维护一份；`main.ts` / `main4.ts` / `main5.ts` 只注入尺寸相关的模型、求解器与文案，`nativeMode.ts` 再收敛四/五阶的共用装配。
- **渲染可验证**：离屏渲染六个面、回读像素、按色相分类，与 `toFacelets()` 逐格比对，保证"看到的颜色"与"求解器读到的状态"一致；另有检查把四帧像素做差，断言魔方的影子真的落在虚拟桌面上且带可测的半影，两项差分分别断言悬停描边真的画出来了（且只覆盖 9 块）、烘焙 AO 真的压暗了缝隙。
- **面片串双向且受检**：三阶 `fromFacelets` 反解状态并校验角块朝向和、棱块朝向和、置换奇偶性；四/五阶 `cubeN/codecN.ts` 用 24 个正旋转逐块匹配并校验长度、颜色计数、固定中心与角块朝向和；非法输入被拒绝并给出原因，而不是让求解器在深搜里崩掉。
- **渲染参数可切换且可验证**：光照预设只改 PMREM 环境贴图旋转与灯组配色；渲染分解逐项关闭直接光 / IBL / 阴影 / 材质；爆炸时烘焙 AO 随分离淡出、合拢恢复。`?check` 的像素级自检覆盖六面颜色、桌面 PCSS 投影与半影、悬停高亮、烘焙 AO 与后处理四项效果（Bloom 提亮、SSAO 只压暗、FXAA 改变边缘、桌面反射提亮）。
- **后处理与自检共存**：`PostFx` 是一条自管理的 HDR 管线而不是 `EffectComposer` 黑盒——它把"场景怎么画"作为回调传入，对比模式的分屏剪裁照常工作（渲染进离屏目标时两半的视口/剪裁写在目标自身字段，避免 three 阴影 pass 重置 scissor 后丢掉半屏）；所有像素自检直接调用 `renderer.render`，材质里的 SSAO / 反射 uniform 在管线外恒为 0，所以自检仍精确验证用户看到的颜色；`checkPostFx` 则用同一套管线逐项开关做差分断言，`checkCompareSplit` 断言对比模式左右两半各有足量贴纸像素。

## 常见问题

- **PowerShell 报错“无法加载文件 npm.ps1，因为在此系统上禁止运行脚本”**：直接使用 `npm.cmd run <script>`，或双击仓库根目录的 `start.cmd`；也可在指定本次会话放开策略：`Set-ExecutionPolicy -Scope Process Bypass`。
- **`npm run check:browser` 提示找不到 Chromium**：脚本会自动回退到本机 Edge / Chrome；若两者都没有，执行 `npm run setup:browser` 安装 Playwright 自带 Chromium，或设置环境变量 `PLAYWRIGHT_CHANNEL=msedge`（可选 `chrome`）后重试。
- **`npm run evaluate4` / `evaluate5` 太慢**：传小样本量与 `--finish kociemba`（或 `--finish layer`）只测一种收尾；默认两种收尾都测，五阶默认 100 样本。
- **Node 版本**：需要 Node.js 22.6+（自检与评测脚本依赖 `--experimental-strip-types`）。
- **WebGL 初始化失败**：页面会在状态栏给出可读提示；请确认使用支持 WebGL2 的现代浏览器并启用硬件加速。
- **性能与降级**：阴影贴图按需刷新（仅在 `view.sync` 与转动动画期间重绘）；静止帧绘制调用默认（HDR 后处理全开）3×3 216 / 4×4 392 / 5×5 623，`?post=off` 时 82 / 154 / 250；帧时间窗持续低于 40 fps 时先关闭后处理再降低像素比；JS 侧尊重 `prefers-reduced-motion`（视角切换与爆炸不再缓动、悬停描边不呼吸）。

更多实现细节、踩坑记录与答辩要点见 [rubik/README.md](rubik/README.md)。

## 许可

代码仅供课程学习参考。
