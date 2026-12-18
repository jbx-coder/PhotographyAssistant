import './style.css';

import {
  GetAppPaths,
  SetAppPath,
  SetCustomApp,
  RemoveCustomApp,
  OpenApp,
  ConfirmQuit,
  LoadProgress,
  SaveProgress,
  SelectWorkspace,
  GetRemovableDrives,
  ListDirectoryContents,
  OpenFile,
  GetThumbnail,
  ImportSelected,
  FilterSelected,
  GetPhotoInfo,
  GetBurstGroups,
  PathExists,
  GetAllDrives,
  GetImportedNames,
  EnsureWorkspaceFolders,
  CopyToClipboard,
  OpenExternalURL,
  FinalizeExport,
  RenameFiles,
  AutoRename,
  RenameOne,
  AIChat,
} from '../wailsjs/go/main/App';
import { EventsOn } from '../wailsjs/runtime/runtime';

const $ = (sel) => document.querySelector(sel);

const STAGES = ['拷卡', '分类筛选', '重命名', '修图调色', '导出发布'];
const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.tif', '.tiff'];
// 所有能显示缩略图的格式：标准图片 + RAW + 视频（后端原生解码或 Shell 预览）
const PREVIEW_EXTS = [
  '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.tif', '.tiff',
  '.cr3', '.cr2', '.crw', '.nef', '.nrw', '.arw', '.srf', '.sr2', '.dng',
  '.raf', '.rw2', '.pef', '.orf', '.3fr', '.iiq', '.erf', '.mef', '.mos', '.mrw',
  '.x3f', '.k25', '.kdc', '.dcr', '.cs1',
  '.mp4', '.mov', '.avi', '.mkv', '.m4v', '.wmv', '.mpg', '.mpeg', '.mts',
];
const JPG_EXTS = ['.jpg', '.jpeg'];
const RAW_OPTIONS = ['DNG', 'CR3', 'ARW', 'CR2', 'NEF', 'RAF', 'RW2', 'PEF', '3FR', 'IIQ', 'ERF', 'MEF', 'ORF'];

const state = {
  appPaths: { ps: '', lr: '', workspace: '', rawFormat: '', customApps: [] },
  editingApp: '',
  progress: [0, 0, 0, 0, 0],
  currentStage: 0,
  furthestStage: 0,      // 历史到达的最远阶段，启动时默认跳到这里
  currentDrive: '',
  allDrives: [],     // 盘符列表：必须在 driveOptions 使用前就有初值
  manualDrive: false,
  browsePath: '',
  crumbStack: [],
  selected: new Set(),       // 拷卡页选中（文件路径）
  filterSelected: new Set(), // 筛选页选中（与拷卡选中完全独立）
  filteredIds: new Set(),    // 已筛选照片的稳定标识（大小_修改时间），抗重命名，写入工作区 json
  anchorPath: '',            // 文件管理器式连选的锚点
  importedNames: new Set(),  // 已导入文件名
  browseItems: [],
  sortBy: 'name',    // 排序依据：name | date | type | size
  sortAsc: true,     // 升序/降序
  groupBy: 'none',   // 分组依据：none | name | date | type | size | custom（custom 由 AI 定义）
  customGroups: [],  // AI 定义的分组：[{ name, paths: [] }]
  // 筛选页（左侧连拍组大图标 + 右侧三模块）
  filterItems: [],        // 工作区\拷卡 文件夹中的文件（含 RAW/MP4）
  filterLoadedPath: '',   // 已加载的筛选目录
  filterUnits: [],        // 显示单元：每个连拍组/单张（含同名合并）一个
  filterUnitIdx: 0,       // 当前焦点所在单元
  filterMemberIdx: 0,     // 当前单元内焦点成员
  imageZoom: 1,           // 右侧大图缩放倍数
  imagePanX: 0,           // 大图平移 X
  imagePanY: 0,           // 大图平移 Y
  previewPath: '',        // 当前大图预览路径（兼容保留）
  previewOpen: true,      // 右侧预览区是否显示
  // 重命名页：工作区\筛选 文件夹的显示项（RAW/JPG 合并、连拍组不合并）+ 独立选中集合
  renameItems: [],        // 显示项（buildDisplayItems，不做连拍组合并）
  renameSelected: new Set(), // 重命名页独立选中集合
  renameLoadedPath: '',   // 重命名页已加载目录
  photoInfos: {},         // 路径 -> EXIF 拍摄参数
  burstGroups: [],        // 连拍组
  aiMessages: [],   // {role, content} 对话历史（上下文记忆）
  aiBusy: false,
};

// ---------- 渲染骨架 ----------
$('#app').innerHTML = `
  <header class="head">
    <div class="head-left">
      <button class="head-item" id="btn-settings">设置 ▾</button>
      <button class="head-item" id="btn-about-author" title="关于作者">关于作者</button>
      <button class="head-item donate-btn" id="btn-donate" title="捐款支持">♡ 捐款</button>
      <div class="settings-menu" id="settings-menu">
        <div class="settings-menu-item" data-app="ps">PS连接</div>
        <div class="settings-menu-item" data-app="lr">LR连接</div>
        <div class="settings-menu-item" data-app="workspace">选择工作区</div>
        <div class="settings-menu-item" data-setting="rawformat">选择raw格式</div>
        <div class="settings-menu-item" data-setting="deepseek">DeepSeek API Key</div>
        <div class="settings-menu-item" data-setting="customapps">其他程序连接</div>
      </div>
    </div>
    <div class="head-right">
    <div class="head-apps" id="head-apps"></div>
    <button class="head-item ai-toggle" id="ai-toggle" title="AI 助手">✦ AI</button>
  </div>
  </header>

  <div class="progress-bar" id="progress-bar"></div>

  <div class="workbench" id="workbench">
    <main class="main-area" id="main-area">
      <div class="main-content" id="main-content"></div>
      <div class="copy-progress" id="copy-progress"><div class="copy-progress-fill" id="copy-progress-fill"></div></div>
    </main>
    <div class="ai-splitter" id="ai-splitter" title="拖动调整宽度"></div>
    <aside class="ai-panel" id="ai-panel">
      <div class="ai-head">
        <span>✦ AI 助手 · DeepSeek</span>
        <button class="ai-close" id="ai-close" title="关闭">×</button>
      </div>
      <div class="ai-messages" id="ai-messages"></div>
      <div class="ai-input-row">
        <textarea id="ai-input" class="ai-input" rows="2" placeholder="让 AI 找照片、读 ISO/快门/光圈、看图识别、分组、勾选、拷卡…（Enter 发送，Shift+Enter 换行）"></textarea>
        <button class="act-btn primary" id="ai-send">发送</button>
      </div>
    </aside>
  </div>

  <div class="modal-mask" id="app-modal">
    <div class="modal">
      <div class="modal-title" id="app-modal-title">连接设置</div>
      <div class="modal-body">
        <label class="field-label" id="app-path-label">地址</label>
        <input type="text" class="text-input" id="app-path-input" placeholder="输入可执行程序地址"/>
      </div>
      <div class="modal-actions">
        <button class="proj-btn" id="btn-app-cancel">取消</button>
        <button class="proj-btn primary" id="btn-app-confirm">确定</button>
      </div>
    </div>
  </div>

  <div class="modal-mask" id="workspace-modal">
    <div class="modal">
      <div class="modal-title">选择工作区</div>
      <div class="modal-body">
        <div class="quit-message">尚未设置工作区，请选择一个文件夹作为工作区</div>
      </div>
      <div class="modal-actions">
        <button class="proj-btn primary" id="btn-workspace-pick">选择文件夹</button>
      </div>
    </div>
  </div>

  <div class="modal-mask" id="raw-modal">
    <div class="modal">
      <div class="modal-title">选择raw格式</div>
      <div class="modal-body">
        <div class="raw-hint">可多选；不选任何项则不合并</div>
        <div class="raw-options" id="raw-options">
          ${RAW_OPTIONS.map(f => `<label class="raw-opt"><input type="checkbox" name="rawfmt" value="${f}"/> <span>${f}</span></label>`).join('')}
        </div>
      </div>
      <div class="modal-actions">
        <button class="proj-btn" id="btn-raw-cancel">取消</button>
        <button class="proj-btn primary" id="btn-raw-confirm">确定</button>
      </div>
    </div>
  </div>

  <div class="modal-mask" id="custom-apps-modal">
    <div class="modal">
      <div class="modal-title">其他程序连接</div>
      <div class="modal-body">
        <div class="custom-app-list" id="custom-app-list"></div>
        <div class="custom-app-form">
          <label class="field-label">程序名称</label>
          <input type="text" class="text-input" id="custom-app-name" placeholder="例如：Capture One"/>
          <label class="field-label">可执行文件地址</label>
          <input type="text" class="text-input" id="custom-app-path" placeholder="例如：D:\\Apps\\Capture One\\Capture One.exe"/>
          <button class="proj-btn primary" id="btn-custom-app-add">添加 / 更新</button>
        </div>
      </div>
      <div class="modal-actions">
        <button class="proj-btn primary" id="btn-custom-apps-close">完成</button>
      </div>
    </div>
  </div>

  <div class="modal-mask" id="eject-modal">
    <div class="modal">
      <div class="modal-title">进入下一步</div>
      <div class="modal-body">
        <div class="quit-message eject-tip">请弹出储存卡以保护数据安全</div>
      </div>
      <div class="modal-actions">
        <button class="proj-btn danger" id="btn-eject-confirm">确定</button>
      </div>
    </div>
  </div>

  <div class="modal-mask" id="export-done-modal">
    <div class="modal">
      <div class="modal-body">
        <div class="export-done-message">已完成导出发布，PhotographyAssistant期待与您再次相聚于影像</div>
      </div>
      <div class="modal-actions">
        <button class="proj-btn primary" id="btn-export-done-confirm">确定</button>
      </div>
    </div>
  </div>

  <div class="modal-mask" id="donate-modal">
    <div class="modal donate-modal">
      <div class="modal-title">捐款支持</div>
      <div class="modal-body">
        <div class="donate-tip">如果这款软件帮到了你，可以扫码支持作者</div>
        <div class="donate-qr-wrap"><img class="donate-qr" src="donate-qrcode.png" alt="捐款二维码"/></div>
      </div>
      <div class="modal-actions">
        <button class="proj-btn primary" id="btn-donate-close">关闭</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>
`;

// ---------- 进度条 ----------
function renderProgress() {
  // 进度条只反映“当前所在步骤”：已越过的步骤满格，当前步骤按其实时进度，未到达的步骤空。
  // 不在进度条上保留“历史到达过的最远步骤”。
  $('#progress-bar').innerHTML = STAGES.map((name, i) => {
    // 前面的阶段满格；当前阶段至少冒尖 10%（即使进度为 0），未到达的阶段空
    const pct = i < state.currentStage ? 100
      : (i === state.currentStage ? Math.max(10, Math.min(100, state.progress[i])) : 0);
    return `
    <div class="progress-stage ${i === state.currentStage ? 'active' : ''}" data-stage="${i}" title="切换到「${name}」">
      <div class="progress-label">${name}</div>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
    </div>`;
  }).join('');
  // 点击进度条快速切换页面
  $('#progress-bar').querySelectorAll('.progress-stage').forEach(el => {
    el.addEventListener('click', () => switchStage(Number(el.dataset.stage)));
  });
}

// 统一阶段切换入口：处理各阶段进入时的数据加载
async function switchStage(index) {
  if (index < 0 || index >= STAGES.length) return;
  if (index === 0) {
    await backToCopyStage();
  } else if (index === 1) {
    await enterFilterStage();
  } else if (index === 2) {
    await enterRenameStage();
  } else {
    await goToStage(index, 0);
  }
}

async function persistProgress() {
  try {
    await SaveProgress({
      currentStage: state.currentStage,
      furthestStage: state.furthestStage,
      stages: state.progress,
      // 拷卡 / 筛选页点选状态，供再次打开时恢复点选框
      copySelected: Array.from(state.selected),
      filterSelected: Array.from(state.filterSelected),
      // 已筛选照片的稳定标识（不含文件名，抗重命名）
      filteredIds: Array.from(state.filteredIds),
      // 阶段内进度位置
      browsePath: state.browsePath || '',
      currentDrive: state.currentDrive || '',
      filterUnitIdx: state.filterUnitIdx || 0,
      filterMemberIdx: state.filterMemberIdx || 0,
    });
  } catch (e) {
    console.error('保存进度失败', e);
  }
}

// 防抖持久化：点选/框选/翻页等高频操作后延时统一落盘，避免频繁写文件
let persistTimer = null;
function schedulePersist(delay = 400) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => { persistTimer = null; renderProgress(); persistProgress(); }, delay);
}

// 根据当前阶段选中比例实时更新进度（拷卡页 / 筛选页）
function updateLiveProgress(value) {
  if (state.currentStage !== 0 && state.currentStage !== 1) return;
  let pct;
  if (value != null) {
    pct = value;
  } else {
    const total = state.currentStage === 1 ? state.filterItems.length : state.browseItems.length;
    const sel = activeSelection().size;
    pct = total > 0 ? Math.min(100, Math.round(sel * 100 / total)) : 0;
  }
  state.progress[state.currentStage] = Math.max(0, Math.min(100, pct));
}

async function goToStage(index, percent) {
  if (index < 0 || index >= STAGES.length) return;
  // 明确切到某一步：该步之后的进度清零（进度条只体现“当前所在步骤”）
  state.progress = state.progress.map((_, i) => i === index ? Math.max(0, Math.min(100, percent == null ? state.progress[i] : percent)) : 0);
  state.currentStage = index;
  if (index > state.furthestStage) state.furthestStage = index; // 记录历史到达的最远阶段
  renderProgress();
  renderMainArea();
  await persistProgress();
}

window.setStageProgress = function (index, percent) {
  if (index < 0 || index >= STAGES.length) return;
  state.progress[index] = Math.max(0, Math.min(100, percent));
  renderProgress();
  schedulePersist();
};

// ---------- 主内容区 ----------
let usbTimer = null;

function driveOptions(selected) {
  if (!Array.isArray(state.allDrives) || !state.allDrives.length) return '<option value="">（未检测到盘符）</option>';
  return state.allDrives.map(d =>
    `<option value="${escapeAttr(d)}" ${d === selected ? 'selected' : ''}>${escapeHtml(d)}</option>`
  ).join('');
}

function renderMainArea() {
  const area = $('#main-content');
  if (state.currentStage === 0) {
    if (state.currentDrive) {
      renderBrowser(area);
    } else {
      area.innerHTML = `
        <div class="stage-panel">
          <div class="stage-hint">请选择储存卡盘符</div>
          <div class="stage-subhint">自动检测不到时可在此手动选择盘符</div>
          <div class="drive-pick-row">
            <select id="drive-pick" class="drive-select">${driveOptions('')}</select>
            <button class="act-btn primary" id="btn-drive-open">打开</button>
          </div>
        </div>
      `;
      const sel = $('#drive-pick');
      $('#btn-drive-open').addEventListener('click', () => {
        if (sel.value) openDrive(sel.value);
        else showToast('没有可打开的盘符', 'warn');
      });
    }
  } else if (state.currentStage === 1) {
    renderFilterView(area);
  } else if (state.currentStage === 2) {
    renderRenameView(area);
  } else if (state.currentStage === 3) {
    renderRetouchView(area);
  } else if (state.currentStage === 4) {
    renderExportView(area);
  } else {
    area.innerHTML = `<div class="stage-panel"><div class="stage-hint stage-placeholder">${STAGES[state.currentStage]}</div></div>`;
  }
}

// ==================== 修图调色页（stage 3）====================
// 顶部只保留「上一步 / 下一步」；工作区左右分栏：左侧点击复制文件夹路径，右侧已连接软件打开按钮
function connectedApps() {
  const apps = [];
  if (state.appPaths.ps) apps.push({ key: 'ps', name: 'PS', path: state.appPaths.ps });
  if (state.appPaths.lr) apps.push({ key: 'lr', name: 'LR', path: state.appPaths.lr });
  const custom = Array.isArray(state.appPaths.customApps) ? state.appPaths.customApps : [];
  for (const c of custom) {
    if (c && c.name && c.path) apps.push({ key: 'custom:' + c.name, name: c.name, path: c.path });
  }
  return apps;
}

function renderRetouchView(area) {
  const ws = (state.appPaths.workspace || '').trim();
  const filterDir = ws ? ws + '\\筛选' : '';
  const exportDir = ws ? ws + '\\导出' : '';
  const apps = connectedApps();

  area.innerHTML = `
    <div class="retouch-view">
      <div class="filter-bar">
        <div class="filter-actions">
          <button class="act-btn next-step" id="btn-retouch-back">上一步</button>
        </div>
        <div class="browser-actions">
          <button class="act-btn next-step" id="btn-retouch-next">下一步</button>
        </div>
      </div>
      <div class="retouch-body">
        <div class="retouch-panel retouch-workspace">
          <div class="retouch-panel-title">工作区路径</div>
          <div class="retouch-hint">单击复制地址 · Shift + 单击打开文件夹</div>
          <div class="path-card" id="path-filter" title="点击复制">
            <span class="path-card-label">筛选文件夹</span>
            <span class="path-card-value">${escapeHtml(filterDir || '未设置工作区')}</span>
            <span class="path-card-copy">复制</span>
          </div>
          <div class="path-card" id="path-export" title="点击复制">
            <span class="path-card-label">导出文件夹</span>
            <span class="path-card-value">${escapeHtml(exportDir || '未设置工作区')}</span>
            <span class="path-card-copy">复制</span>
          </div>
        </div>
        <div class="retouch-panel retouch-apps">
          <div class="retouch-panel-title">已连接的软件</div>
          <div class="retouch-hint">点击按钮打开，连接可在设置中配置</div>
          <div class="retouch-app-list">
            ${apps.length ? apps.map(a => `
              <button class="retouch-app-btn" data-app="${escapeAttr(a.key)}" title="${escapeAttr(a.path)}">
                <span class="retouch-app-name">${escapeHtml(a.name)}</span>
                <span class="retouch-app-path">${escapeHtml(a.path)}</span>
              </button>`).join('') : '<div class="retouch-empty">尚未连接任何软件，请在右上角设置中添加。</div>'}
          </div>
        </div>
      </div>
    </div>`;

  $('#btn-retouch-back').addEventListener('click', async () => { await switchStage(2); });
  $('#btn-retouch-next').addEventListener('click', async () => { await goToStage(4, 0); });

  const handlePathCard = (e, path, label) => {
    if (!path) { showToast('尚未设置工作区', 'warn'); return; }
    if (e.shiftKey) {
      // Shift + 单击：用系统文件管理器打开文件夹
      OpenFile(path).catch(err => showToast('打开文件夹失败：' + err, 'error'));
      return;
    }
    // 普通单击：复制地址
    CopyToClipboard(path).then(() => showToast('已复制' + label + '地址', 'success'))
      .catch(err => showToast('复制失败：' + err, 'error'));
  };
  $('#path-filter').addEventListener('click', (e) => handlePathCard(e, filterDir, '筛选文件夹'));
  $('#path-export').addEventListener('click', (e) => handlePathCard(e, exportDir, '导出文件夹'));

  area.querySelectorAll('.retouch-app-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      try { await OpenApp(btn.dataset.app); }
      catch (e) { showToast('打开失败：' + e, 'error'); }
    });
  });
}

// ==================== 导出发布页（stage 4）====================
function renderExportView(area) {
  area.innerHTML = `
    <div class="export-view">
      <button class="export-confirm-btn" id="btn-confirm-export">确认导出发布</button>
    </div>`;
  $('#btn-confirm-export').addEventListener('click', doFinalizeExport);
}

// 确认导出发布：后端完成拷卡删除、筛选文件移入工作区、进度json删除、清空工作区配置；
// 成功后弹出应用内提示，确定后重置前端到「尚未设置工作区」状态（与首次启动一致）。
async function doFinalizeExport() {
  const btn = $('#btn-confirm-export');
  if (btn) { btn.disabled = true; btn.textContent = '正在导出…'; }
  try {
    await FinalizeExport();
    $('#export-done-modal').classList.add('show');
  } catch (e) {
    showToast('导出发布失败：' + e, 'error');
    if (btn) { btn.disabled = false; btn.textContent = '确认导出发布'; }
  }
}

// 导出完成弹窗「确定」：回到未设置工作区状态
$('#btn-export-done-confirm').addEventListener('click', async () => {
  $('#export-done-modal').classList.remove('show');
  // 重置所有前端状态
  state.currentStage = 0;
  state.furthestStage = 0;
  state.progress = [0, 0, 0, 0, 0];
  state.currentDrive = '';
  state.browsePath = '';
  state.browseItems = [];
  state.selected.clear();
  state.filterSelected.clear();
  state.filteredIds.clear();
  state.renameSelected.clear();
  state.filterItems = [];
  state.filterUnits = [];
  state.renameItems = [];
  state.importedNames.clear();
  // 重新读取 apps.json：workspace 已被后端清空
  try { state.appPaths = await GetAppPaths(); renderAppButtons(); } catch (e) { /* 忽略 */ }
  renderProgress();
  // 弹出工作区选择框（与没有工作区时启动程序一致）
  $('#workspace-modal').classList.add('show');
  renderMainArea();
});

// 进入筛选阶段：打开工作区\拷卡 文件夹
async function enterFilterStage() {
  const ws = (state.appPaths.workspace || '').trim();
  if (!ws) {
    showToast('请先设置工作区', 'warn');
    return;
  }
  // 若工作区缺少拷卡/筛选等子文件夹，自动创建，不再因缺文件夹报错
  try { await EnsureWorkspaceFolders(); } catch (e) { /* 创建失败由后续读取给出提示 */ }
  const copyDir = ws + '\\拷卡';
  await goToStage(1, 5);
  state.filterLoadedPath = copyDir;
  state.previewPath = '';
  state.previewOpen = true;
  state.filterUnitIdx = 0;
  state.filterMemberIdx = 0;
  // 筛选页有自己独立的选中集合，进入时清空；与拷卡页选中互不影响
  state.filterSelected.clear();
  state.anchorPath = '';
  state.imageZoom = 1; state.imagePanX = 0; state.imagePanY = 0;
  await loadFilterFolder();
}

// 从筛选页返回拷卡页面
async function backToCopyStage() {
  state.filterSelected.clear();
  await goToStage(0, state.progress[0] || 0);
}

// ==================== 重命名页 ====================
// 数据源：工作区\筛选 文件夹（筛选阶段「筛选」按钮拷入的照片）
async function enterRenameStage() {
  const ws = (state.appPaths.workspace || '').trim();
  if (!ws) { showToast('请先设置工作区', 'warn'); return; }
  try { await EnsureWorkspaceFolders(); } catch (e) { /* 忽略 */ }
  state.renameLoadedPath = ws + '\\筛选';
  state.renameSelected.clear();
  await goToStage(2, state.progress[2] || 0);
  await loadRenameFolder();
}

async function loadRenameFolder() {
  const dir = state.renameLoadedPath;
  if (!dir) return;
  try {
    const items = await ListDirectoryContents(dir);
    // 只显示文件；RAW/JPG 合并为一个显示项，但连拍组不合并（每项独立一格）
    state.renameItems = buildDisplayItems(items.filter(it => !it.isDir));
    state.renameSelected.clear();
    renderMainArea();
  } catch (e) {
    state.renameItems = [];
    renderMainArea();
    showToast('读取筛选文件夹失败：' + e, 'error');
  }
}

// 内联重命名输入框（仿 Windows 资源管理器 F2）：替换图标标题为输入框
function beginRename(el, idx) {
  const d = state.renameItems[idx];
  if (!d) return;
  const paths = displayPaths(d);
  const curPath = displayPath(d);
  const curName = basename(curPath);
  const stem = curName.includes('.') ? curName.substring(0, curName.lastIndexOf('.')) : curName;

  const title = el.querySelector('.rename-tile-title');
  if (!title || el.querySelector('.rename-input')) return;
  const oldHtml = title.innerHTML;
  title.innerHTML = `<input class="rename-input" type="text" value="${escapeAttr(stem)}" />`;
  const input = title.querySelector('.rename-input');
  input.focus();
  input.select();
  let done = false;
  const commit = async (save) => {
    if (done) return;
    done = true;
    const newStem = input.value.trim();
    title.innerHTML = oldHtml;
    if (!save || !newStem || newStem === stem) return;
    // 合并项：RAW 与 JPG 用同一编号/名称，扩展名各自保留
    const pairs = paths.map(p => ({ path: p, newName: newStem }));
    try {
      const res = await RenameFiles(pairs);
      if (res.failed > 0) showToast('部分重命名失败：' + (res.errors || []).join('; '), 'warn');
      else showToast('已重命名为 ' + newStem, 'success');
      await loadRenameFolder();
    } catch (e) {
      showToast('重命名失败：' + e, 'error');
    }
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  input.addEventListener('blur', () => commit(true));
}

function renderRenameView(area) {
  area.innerHTML = `
    <div class="rename-view">
      <div class="filter-bar">
        <div class="filter-actions">
          <button class="act-btn next-step" id="btn-rename-back">上一步</button>
        </div>
        <div class="browser-actions">
          <button class="act-btn primary" id="btn-auto-rename" title="按拍摄时间排序，从小到大连续编号；编号位数自动按文件数计算；同名 RAW/JPG 同编号">自动重命名</button>
          <button class="act-btn next-step" id="btn-rename-next">下一步</button>
        </div>
      </div>
      <div class="rename-body">
        <div class="rename-tip">Shift + 单击 重命名 · 双击打开照片</div>
        <div class="rename-grid" id="rename-grid"></div>
      </div>
    </div>`;

  const grid = $('#rename-grid');
  const items = state.renameItems;
  grid.innerHTML = items.map((d, i) => {
    const p = displayPath(d);
    const name = basename(p);
    const stem = name.includes('.') ? name.substring(0, name.lastIndexOf('.')) : name;
    const merged = d.kind === 'merged';
    return `<div class="rename-tile" data-idx="${i}" data-thumb="${escapeAttr(p)}" data-img="${isPreviewable(d)}" title="双击打开 · Shift+单击重命名">
      <div class="rename-thumb"><div class="tile-icon file-icon">${isPreviewable(d) ? '🖼️' : '📄'}</div></div>
      <div class="rename-tile-title">${escapeHtml(stem)}</div>
      ${merged ? '<span class="rename-merged-badge">RAW+JPG</span>' : ''}
    </div>`;
  }).join('');

  // 缩略图懒加载
  if (typeof IntersectionObserver !== 'undefined') {
    const ob = new IntersectionObserver((entries) => {
      entries.forEach(en => {
        if (!en.isIntersecting) return;
        const el = en.target;
        ob.unobserve(el);
        if (el.dataset.img !== 'true') return;
        GetThumbnail(el.dataset.thumb, 320).then(dataUrl => {
          const box = el.querySelector('.rename-thumb');
          if (box && dataUrl && box.isConnected) box.innerHTML = `<img src="${dataUrl}" draggable="false"/>`;
        }).catch(() => {});
      });
    }, { root: grid, rootMargin: '200px' });
    grid.querySelectorAll('.rename-tile').forEach(el => ob.observe(el));
  } else {
    grid.querySelectorAll('.rename-tile').forEach(el => {
      if (el.dataset.img !== 'true') return;
      GetThumbnail(el.dataset.thumb, 320).then(dataUrl => {
        const box = el.querySelector('.rename-thumb');
        if (box && dataUrl) box.innerHTML = `<img src="${dataUrl}" draggable="false"/>`;
      }).catch(() => {});
    });
  }

  grid.querySelectorAll('.rename-tile').forEach(el => {
    const idx = Number(el.dataset.idx);
    el.addEventListener('click', (e) => {
      if (e.target.closest('.rename-input')) return;
      if (e.shiftKey) { beginRename(el, idx); return; }
      // 普通单击无选择动作（点选框已去掉）
    });
    // 双击：用系统默认程序打开（合并项打开 JPG）
    el.addEventListener('dblclick', (e) => {
      if (e.target.closest('.rename-input')) return;
      const d = state.renameItems[idx];
      if (!d) return;
      const p = displayPath(d);
      if (!p) return;
      OpenFile(p).catch(err => showToast('打开失败：' + err, 'error'));
    });
  });

  $('#btn-rename-back').addEventListener('click', async () => { await switchStage(1); });
  $('#btn-rename-next').addEventListener('click', async () => { await goToStage(3, 0); });
  $('#btn-auto-rename').addEventListener('click', doAutoRename);
}

async function doAutoRename() {
  if (!state.renameItems.length) { showToast('没有可重命名的照片', 'warn'); return; }
  // 编号位数由后端按文件单元数自动计算，UI 不再提供位数设置
  try {
    const res = await AutoRename(state.renameLoadedPath, 0);
    if (res.failed > 0) showToast('自动重命名完成，但有 ' + res.failed + ' 个失败', 'warn');
    else showToast('已按拍摄时间重命名 ' + res.success + ' 张', 'success');
    await loadRenameFolder();
  } catch (e) {
    showToast('自动重命名失败：' + e, 'error');
  }
}

async function loadFilterFolder() {
  const dir = state.filterLoadedPath;
  if (!dir) return;
  try {
    const items = await ListDirectoryContents(dir);
    // 所有文件都显示（JPG / RAW / MP4 等），排除目录
    state.filterItems = items.filter(it => !it.isDir);
    // 构建路径→条目映射，供"已筛选项不可再选"按稳定标识判定
    filterPathItem = new Map(state.filterItems.map(it => [it.path, it]));
    state.filterUnits = buildFilterUnits();
    // 默认聚焦第一个单元的第一张
    if (state.filterUnits.length) {
      state.filterUnitIdx = 0;
      state.filterMemberIdx = 0;
      state.previewPath = focusPath();
    } else {
      state.previewPath = '';
    }
    // 异步加载拍摄参数与连拍组（不阻塞界面）
    renderMainArea();
    loadFilterMeta(dir);
  } catch (e) {
    state.filterItems = [];
    state.filterUnits = [];
    renderMainArea();
    showToast('读取拷卡文件夹失败：' + e, 'error');
  }
}

// 把筛选文件整理成显示单元：同名 JPG+RAW 合并为一个单元（两个点选框），
// 同一连拍组的多个单元再合并共用一个左侧大图标。
function buildFilterUnits() {
  const display = buildDisplayItems(state.filterItems || []);
  const sorted = display.slice().sort(makeComparator());
  // 计算每个 display 属于哪个连拍组（按任意成员路径匹配）
  const groupOf = new Map();
  sorted.forEach((d, idx) => {
    const paths = displayPaths(d).map(p => String(p).toLowerCase());
    let gi = -1;
    for (let i = 0; i < state.burstGroups.length; i++) {
      const g = state.burstGroups[i];
      if (g.paths.some(p => paths.includes(String(p).toLowerCase()))) { gi = i; break; }
    }
    groupOf.set(idx, gi);
  });
  const units = [];
  const burstUnitMap = new Map(); // 连拍组索引 -> unit
  sorted.forEach((d, idx) => {
    const gi = groupOf.get(idx);
    if (gi >= 0) {
      if (burstUnitMap.has(gi)) {
        burstUnitMap.get(gi).members.push(d);
      } else {
        const unit = { key: 'burst-' + gi, name: state.burstGroups[gi].name || ('连拍 ' + (gi + 1)), burst: state.burstGroups[gi], members: [d] };
        burstUnitMap.set(gi, unit);
        units.push(unit);
      }
    } else {
      units.push({ key: 'single-' + idx + '-' + displayPath(d), name: d.name || basename(displayPath(d)), burst: null, members: [d] });
    }
  });
  return units;
}

// 当前焦点单元/成员的代表路径（合并项用 JPG）
function focusUnit() { return state.filterUnits[state.filterUnitIdx] || null; }
function focusDisplay() {
  const u = focusUnit();
  return u ? u.members[state.filterMemberIdx] || u.members[0] : null;
}
async function loadFilterMeta(dir) {
  const paths = state.filterItems.map(it => it.path);
  if (!paths.length) return;
  try {
    // 先读连拍组，再据此重建单元结构（让连拍组合并共用图标）
    const groups = await GetBurstGroups(paths, 2);
    state.burstGroups = groups || [];
    state.filterUnits = buildFilterUnits();
    // 限制焦点索引不过界
    if (state.filterUnitIdx >= state.filterUnits.length) { state.filterUnitIdx = 0; state.filterMemberIdx = 0; }
    const fu = focusUnit();
    if (fu && state.filterMemberIdx >= fu.members.length) state.filterMemberIdx = 0;
    state.previewPath = focusPath();
    // 分批读取 EXIF（每批 20 张）
    for (let i = 0; i < paths.length; i += 20) {
      const infos = await GetPhotoInfo(paths.slice(i, i + 20));
      (infos || []).forEach(info => { state.photoInfos[info.path] = info; });
    }
    // 元数据到位后重绘筛选页
    renderMainArea();
  } catch (e) {
    console.error('读取筛选元数据失败', e);
  }
}

// 筛选页键盘：← → 切换成员；Shift+← → 按连拍组（单元）切换
function filterStep(delta, byGroup) {
  const units = state.filterUnits;
  if (!units.length) return;
  if (byGroup) {
    state.filterUnitIdx = Math.max(0, Math.min(units.length - 1, state.filterUnitIdx + delta));
    state.filterMemberIdx = 0;
  } else {
    let ui = state.filterUnitIdx, mi = state.filterMemberIdx + delta;
    while (ui >= 0 && ui < units.length) {
      const len = units[ui].members.length;
      if (mi < 0) { ui--; if (ui >= 0) mi = units[ui].members.length - 1; }
      else if (mi >= len) { ui++; mi = 0; }
      else break;
    }
    if (ui < 0) { ui = 0; mi = 0; }
    if (ui >= units.length) { ui = units.length - 1; mi = units[ui].members.length - 1; }
    state.filterUnitIdx = ui;
    state.filterMemberIdx = mi;
  }
  state.previewPath = focusPath();
  state.imageZoom = 1; state.imagePanX = 0; state.imagePanY = 0;
  renderMainArea();
  // 记录筛选页浏览位置，供再次打开时恢复
  schedulePersist();
}

// 当前焦点对应代表路径
function focusPath() {
  const u = focusUnit();
  if (!u) return '';
  const d = u.members[state.filterMemberIdx] || u.members[0];
  return d ? displayPath(d) : '';
}

// 手动/自动选盘进入文件管理器
function openDrive(drive) {
  state.manualDrive = true;
  state.currentDrive = drive;
  state.browsePath = drive + '\\';
  state.crumbStack = [{ name: drive, path: state.browsePath }];
  state.selected.clear();
  state.anchorPath = '';
  loadDirectory(state.browsePath);
}

// 切换盘符（浏览页顶部下拉）
function switchDrive(drive) {
  if (!drive) return;
  openDrive(drive);
}

// ---------- USB 检测：未手动选盘时才自动检测 ----------
async function detectUsb() {
  if (state.manualDrive) return;
  try {
    const drives = await GetRemovableDrives();
    if (drives.length > 0) {
      const first = drives[0];
      if (first !== state.currentDrive) {
        state.currentDrive = first;
        state.browsePath = first + '\\';
        state.crumbStack = [{ name: first, path: state.browsePath }];
        state.selected.clear();
        state.anchorPath = '';
        await loadDirectory(state.browsePath);
      }
    } else if (state.currentDrive) {
      state.currentDrive = '';
      state.browsePath = '';
      state.crumbStack = [];
      state.selected.clear();
      state.anchorPath = '';
      renderMainArea();
    }
  } catch (e) {
    console.error('检测USB设备失败', e);
  }
}

// ---------- 文件管理器（模仿 LR 导入页面） ----------
async function loadDirectory(path) {
  try {
    const [items, imported] = await Promise.all([
      ListDirectoryContents(path),
      GetImportedNames().catch(() => ({})),
    ]);
    state.importedNames = new Set(Object.keys(imported || {}));
    state.browsePath = path;
    state.browseItems = items;
    renderBrowser($('#main-content'), items);
  } catch (e) {
    console.error('读取目录失败', e);
  }
}

// 异步逐张加载缩略图，避免阻塞列表显示
async function loadThumbnails(grid) {
  const imgTiles = grid.querySelectorAll('.tile[data-image="true"]');
  for (const tile of imgTiles) {
    const path = tile.dataset.path;
    const holder = tile.querySelector('.tile-thumb');
    if (!holder) continue;
    try {
      const dataUrl = await GetThumbnail(path, 220);
      if (dataUrl && holder.isConnected) {
        holder.innerHTML = `<img src="${dataUrl}" draggable="false"/>`;
      }
    } catch (e) { /* 单张失败不影响其它 */ }
  }
}

// 去掉扩展名后的主名（用于 RAW/JPG 配对）
function stemOf(it) {
  return (it.name || '').slice(0, (it.name || '').length - (it.ext || '').length).toLowerCase();
}

// 把原始条目整理为显示条目：RAW + 同名 JPG 合并为一个
function buildDisplayItems(items) {
  const rawExts = new Set((state.appPaths.rawFormat || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean).map(s => '.' + s));
  const result = [];
  const used = new Set();
  for (const it of items) {
    if (used.has(it.path)) continue;
    if (!it.isDir && rawExts.size > 0 && rawExts.has(it.ext)) {
      const jpg = items.find(x =>
        !x.isDir && !used.has(x.path) && JPG_EXTS.includes(x.ext) && stemOf(x) === stemOf(it)
      );
      if (jpg) {
        result.push({ kind: 'merged', raw: it, jpg: jpg, thumb: jpg.path, name: stemOf(it), openPath: jpg.path });
        used.add(it.path);
        used.add(jpg.path);
        continue;
      }
    }
    result.push({ kind: 'single', item: it, name: it.name, openPath: it.path });
  }
  return result;
}

// 生成点选框 HTML：imported=已导入（绿勾固定）；side=left/right
function checkHtml(path, label, side) {
  const imported = state.importedNames.has(basename(path));
  const sel = state.selected.has(path) && !imported;
  const cls = ['tile-check', side === 'left' ? 'check-left' : (side === 'right' ? 'check-right' : ''),
    imported ? 'imported' : (sel ? 'checked' : '')].filter(Boolean).join(' ');
  return `<div class="${cls}" data-check-path="${escapeAttr(path)}" ${label ? `data-label="${label}"` : ''}>${label ? `<span class="check-label">${label}</span>` : ''}</div>`;
}

// ---------- 排序与分组（仿 Windows 文件管理器） ----------
// 取显示条目的代表属性：合并项用其 JPG 代表，单条目用自身
function repOf(d) {
  if (d.kind === 'merged') {
    return { name: d.name, ext: (d.jpg.ext || ''), isDir: false, size: d.jpg.size || 0, modTime: d.jpg.modTime || 0 };
  }
  const it = d.item;
  return { name: it.name || '', ext: it.ext || '', isDir: !!it.isDir, size: it.size || 0, modTime: it.modTime || 0 };
}

// 类型友好名（用于按类型排序/分组）
function typeName(ext) {
  const e = (ext || '').toLowerCase();
  const map = {
    '.jpg': 'JPEG 图像', '.jpeg': 'JPEG 图像', '.png': 'PNG 图像', '.gif': 'GIF 图像',
    '.bmp': 'BMP 图像', '.webp': 'WebP 图像', '.tif': 'TIFF 图像', '.tiff': 'TIFF 图像',
    '.cr3': 'CR3 图像', '.cr2': 'CR2 图像', '.nef': 'NEF 图像', '.arw': 'ARW 图像',
    '.dng': 'DNG 图像', '.raf': 'RAF 图像', '.rw2': 'RW2 图像', '.pef': 'PEF 图像',
    '.3fr': '3FR 图像', '.iiq': 'IIQ 图像', '.erf': 'ERF 图像', '.mef': 'MEF 图像', '.orf': 'ORF 图像',
    '.mp4': 'MP4 视频', '.mov': 'MOV 视频', '.avi': 'AVI 视频',
    '.pdf': 'PDF 文档', '.txt': '文本文档', '.zip': '压缩文件',
  };
  return map[e] || (e ? e.slice(1).toUpperCase() + ' 文件' : '文件');
}

function collator(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function makeComparator() {
  const dir = state.sortAsc ? 1 : -1;
  return (x, y) => {
    const a = repOf(x), b = repOf(y);
    // 文件夹始终排在文件前面（与 Windows 一致，不受升降序影响）
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    let c = 0;
    switch (state.sortBy) {
      case 'date': c = a.modTime - b.modTime; break;
      case 'size': c = a.size - b.size; break;
      case 'type': c = collator(typeName(a.ext), typeName(b.ext)); break;
      default: c = collator(a.name, b.name);
    }
    if (c === 0) c = collator(a.name, b.name);
    return c * dir;
  };
}

function dateGroupLabel(ts) {
  if (!ts) return '未知日期';
  const d = new Date(ts * 1000), now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((today - that) / 86400000);
  if (days <= 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 7) return '最近 7 天';
  if (days < 30) return '最近 30 天';
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月';
}

function sizeGroupLabel(size) {
  if (size < 10240) return '微小（小于 10 KB）';
  if (size < 1048576) return '小（10 KB - 1 MB）';
  if (size < 104857600) return '中（1 - 100 MB）';
  if (size < 1073741824) return '大（100 MB - 1 GB）';
  return '超大（大于 1 GB）';
}

function nameGroupLabel(name) {
  const ch = (name || '').trim().charAt(0).toUpperCase();
  if (!ch || /[0-9]/.test(ch)) return '#';
  if (/[A-Z]/.test(ch)) return ch;
  if (/[\u4e00-\u9fa5]/.test(ch)) return ch; // 中文按首字分组
  return '#';
}

// 显示条目的代表文件路径（合并项用 JPG，便于读取 EXIF）
function displayPath(d) {
  return d.kind === 'merged' ? d.jpg.path : d.item.path;
}

// 显示条目包含的所有原始文件路径（合并项含 RAW + JPG）
function displayPaths(d) {
  return d.kind === 'merged' ? [d.raw.path, d.jpg.path] : [d.item.path];
}

// 已筛选照片的稳定标识：大小 + 修改时间（Unix 秒），不含文件名。
// 重命名只改文件名，不改变大小与修改时间，因此该标识能在重命名后继续匹配。
function stableId(it) {
  if (!it) return '';
  return (it.size || 0) + '_' + (it.modTime || 0);
}
// 一个显示单元是否已被筛选：其任一原始文件的稳定标识在集合中即为已筛选。
function isUnitFiltered(d) {
  if (!d || state.filteredIds.size === 0) return false;
  const items = d.kind === 'merged' ? [d.raw.item || d.raw, d.jpg.item || d.jpg] : [d.item];
  return items.some(it => state.filteredIds.has(stableId(it)));
}

// 路径 -> 原始文件条目映射（筛选页加载时构建），用于按路径判定稳定标识
let filterPathItem = new Map();

// 单个路径是否已被筛选（按稳定标识匹配，抗重命名）
function isPathFiltered(path) {
  if (!path || state.filteredIds.size === 0) return false;
  const it = filterPathItem.get(path);
  return it ? state.filteredIds.has(stableId(it)) : false;
}

// 一个显示单元内「尚未筛选」的所有原始路径（已筛选的不可再被选中）
function unitSelectablePaths(u) {
  const paths = [];
  if (!u) return paths;
  u.members.forEach(m => displayPaths(m).forEach(p => { if (!isPathFiltered(p)) paths.push(p); }));
  return paths;
}

// 一个显示单元是否已全部筛选（用于左侧单元框显示绿勾并锁定）
function isUnitAllFiltered(u) {
  const selectable = u ? unitSelectablePaths(u) : [];
  if (!u) return false;
  let total = 0;
  u.members.forEach(m => displayPaths(m).forEach(() => { total++; }));
  return total > 0 && selectable.length === 0;
}

// 当前显示条目是否属于某个自定义分组
function inCustomGroup(d, group) {
  if (!group || !group.paths) return false;
  const set = new Set(group.paths.map(p => String(p).toLowerCase()));
  return displayPaths(d).some(p => set.has(String(p).toLowerCase()));
}

function groupLabelFor(d) {
  const rep = repOf(d);
  if (rep.isDir) return '文件夹';
  switch (state.groupBy) {
    case 'name': return nameGroupLabel(rep.name);
    case 'date': return dateGroupLabel(rep.modTime);
    case 'type': return typeName(rep.ext);
    case 'size': return sizeGroupLabel(rep.size);
    default: return '';
  }
}

function groupDisplayItems(display) {
  const sorted = display.slice().sort(makeComparator());
  if (state.groupBy === 'none') return [{ label: '', items: sorted }];

  // 自定义分组：完全按 AI 给出的组名与成员，未列出的归入「其他」
  if (state.groupBy === 'custom') {
    const groups = state.customGroups.map(g => ({ label: g.name, items: [] }));
    const rest = [];
    for (const d of sorted) {
      let hit = -1;
      for (let i = 0; i < state.customGroups.length; i++) {
        if (inCustomGroup(d, state.customGroups[i])) { hit = i; break; }
      }
      if (hit >= 0) groups[hit].items.push(d);
      else rest.push(d);
    }
    const out = groups.filter(g => g.items.length > 0);
    // 当前目录完全没有命中任何 AI 分组时，退回不分组显示，避免满屏「其他」
    if (!out.length) return [{ label: '', items: sorted }];
    if (rest.length > 0) out.push({ label: '其他', items: rest });
    return out;
  }

  const groups = [];
  const index = {};
  for (const d of sorted) {
    const label = groupLabelFor(d);
    if (!(label in index)) {
      index[label] = groups.length;
      groups.push({ label, items: [] });
    }
    groups[index[label]].items.push(d);
  }
  return groups;
}

// 单个显示条目 → tile HTML
function tileHtml(d) {
  if (d.kind === 'merged') {
    const isImage = JPG_EXTS.includes(d.jpg.ext);
    return `<div class="tile merged" data-path="${escapeAttr(d.openPath)}" data-dir="false" data-image="${isImage}">
        <div class="tile-visual">
          <div class="tile-thumb"><div class="tile-icon file-icon">🖼️</div></div>
          ${checkHtml(d.raw.path, 'RAW', 'left')}
          ${checkHtml(d.jpg.path, 'JPG', 'right')}
        </div>
        <div class="tile-name" title="${escapeAttr(d.name)}">${escapeHtml(d.name)}</div>
      </div>`;
  }
  const it = d.item;
  const isImage = !it.isDir && PREVIEW_EXTS.includes(it.ext);
  let iconHtml;
  if (it.isDir) {
    iconHtml = `<div class="tile-icon folder-icon">📁</div>`;
  } else if (isImage) {
    iconHtml = `<div class="tile-thumb"><div class="tile-icon file-icon">🖼️</div></div>`;
  } else {
    iconHtml = `<div class="tile-icon file-icon">📄</div>`;
  }
  return `<div class="tile" data-path="${escapeAttr(it.path)}" data-dir="${it.isDir}" data-image="${isImage}">
      <div class="tile-visual">
        ${iconHtml}
        ${checkHtml(it.path, '', 'single')}
      </div>
      <div class="tile-name" title="${escapeAttr(it.name)}">${escapeHtml(it.name)}</div>
    </div>`;
}

// ---------- 文件管理器式选择（单击 / Ctrl / Shift / 框选） ----------
function selectableTiles(grid) {
  if (!grid) return [];
  return Array.from(grid.querySelectorAll('.tile')).filter(t => tilePaths(t).length > 0);
}

// 一个 tile 对应的可选文件路径（合并项含 RAW + JPG；已导入项不可选）
function tilePaths(tile) {
  return Array.from(tile.querySelectorAll('.tile-check:not(.imported)'))
    .map(c => c.dataset.checkPath)
    .filter(Boolean);
}

function findTileByPath(grid, path) {
  if (!grid || !path) return null;
  return selectableTiles(grid).find(t => t.dataset.path === path || tilePaths(t).includes(path)) || null;
}

function clearTileSelection() {
  state.selected.clear();
  state.anchorPath = '';
}

function setTileSelected(tile, on) {
  tilePaths(tile).forEach(p => {
    if (on) state.selected.add(p);
    else state.selected.delete(p);
  });
}

function toggleTile(tile) {
  const paths = tilePaths(tile);
  if (!paths.length) return;
  const allOn = paths.every(p => state.selected.has(p));
  paths.forEach(p => {
    if (allOn) state.selected.delete(p);
    else state.selected.add(p);
  });
}

// Shift 连选：从上一个锚点到当前项（含），只追加，不清除已有选择
function selectTileRange(grid, fromTile, toTile) {
  const tiles = selectableTiles(grid);
  const a = tiles.indexOf(fromTile);
  const b = tiles.indexOf(toTile);
  if (a < 0 || b < 0) return;
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  for (let i = lo; i <= hi; i++) setTileSelected(tiles[i], true);
}

// 分组头的“全选本组 / 取消本组”按钮
function groupPaths(groupEl) {
  const paths = [];
  selectableTiles(groupEl).forEach(t => tilePaths(t).forEach(p => paths.push(p)));
  return paths;
}

function updateGroupSelectLabels() {
  document.querySelectorAll('#browser-grid .tile-group[data-group]').forEach(g => {
    const btn = g.querySelector('.group-select');
    if (!btn) return;
    const paths = groupPaths(g);
    const allOn = paths.length > 0 && paths.every(p => state.selected.has(p));
    btn.textContent = allOn ? '取消本组' : '全选本组';
  });
}

function toggleGroupSelection(gi) {
  const g = document.querySelector(`#browser-grid .tile-group[data-group="${gi}"]`);
  if (!g) return;
  const paths = groupPaths(g);
  if (!paths.length) return;
  const allOn = paths.every(p => state.selected.has(p));
  paths.forEach(p => {
    if (allOn) state.selected.delete(p);
    else state.selected.add(p);
  });
  updateGroupSelectLabels();
  refreshSelection();
}

let marqueeState = null;
let thumbObserver = null; // 筛选页左侧缩略图懒加载观察器

// 框选过程：实时高亮与鼠标矩形相交的条目
document.addEventListener('mousemove', (e) => {
  if (!marqueeState) return;
  const m = marqueeState;
  const left = Math.min(m.startX, e.clientX);
  const top = Math.min(m.startY, e.clientY);
  const width = Math.abs(e.clientX - m.startX);
  const height = Math.abs(e.clientY - m.startY);
  m.box.style.left = left + 'px';
  m.box.style.top = top + 'px';
  m.box.style.width = width + 'px';
  m.box.style.height = height + 'px';

  const grid = $('#browser-grid');
  state.selected.clear();
  m.base.forEach(p => state.selected.add(p));
  if (grid) {
    const rect = { left, top, right: left + width, bottom: top + height };
    selectableTiles(grid).forEach(tile => {
      const tr = tile.getBoundingClientRect();
      if (!tr.width || !tr.height) return;
      if (tr.right >= rect.left && tr.left <= rect.right && tr.bottom >= rect.top && tr.top <= rect.bottom) {
        tilePaths(tile).forEach(p => state.selected.add(p));
      }
    });
  }
  refreshSelection();
});

document.addEventListener('mouseup', () => {
  if (!marqueeState) return;
  marqueeState.box.remove();
  marqueeState = null;
  document.body.classList.remove('marquee-active');
  refreshSelection();
});

// Ctrl+A 全选/全不选；Esc 取消选择（拷卡页与筛选页各自独立）
document.addEventListener('keydown', (e) => {
  const tag = ((e.target && e.target.tagName) || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;
  const isSelectAll = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a';
  // 筛选页：Ctrl+A 作用于 filterSelected（含合并项的 RAW+JPG 全部路径）
  if (state.currentStage === 1) {
    if (isSelectAll) {
      e.preventDefault();
      const paths = state.filterItems.map(it => it.path).filter(p => !isPathFiltered(p));
      const allOn = paths.length > 0 && paths.every(p => state.filterSelected.has(p));
      state.filterSelected.clear();
      if (!allOn) paths.forEach(p => state.filterSelected.add(p));
      refreshSelection();
    } else if (e.key === 'Escape') {
      state.filterSelected.clear();
      refreshSelection();
    }
    return;
  }
  // 拷卡页
  const grid = $('#browser-grid');
  if (!grid || !state.currentDrive) return;
  if (isSelectAll) {
    e.preventDefault();
    const tiles = selectableTiles(grid);
    const allSelected = tiles.length > 0 && tiles.every(t => tilePaths(t).every(p => state.selected.has(p)));
    clearTileSelection();
    if (!allSelected) {
      tiles.forEach(t => setTileSelected(t, true));
      if (tiles.length) state.anchorPath = tiles[tiles.length - 1].dataset.path;
    }
    refreshSelection();
  } else if (e.key === 'Escape') {
    clearTileSelection();
    refreshSelection();
  }
});

// 分组筛选页：←/→ 逐张切换，Shift+←/→ 按连拍组切换
document.addEventListener('keydown', (e) => {
  if (state.currentStage !== 1) return;
  const tag = ((e.target && e.target.tagName) || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  filterStep(e.key === 'ArrowRight' ? 1 : -1, e.shiftKey);
});

function renderBrowser(area, items) {
  if (!items) items = state.browseItems;
  const crumbs = state.crumbStack.map((c, i) =>
    `<span class="crumb ${i === state.crumbStack.length - 1 ? 'current' : ''}" data-idx="${i}">${escapeHtml(c.name)}</span>`
  ).join('<span class="crumb-sep">›</span>');

  const display = buildDisplayItems(items || []);
  const groups = groupDisplayItems(display);
  const tiles = groups.map((g, gi) => {
    const head = g.label ? `<div class="group-head"><span class="group-toggle">▾</span>${escapeHtml(g.label)}<span class="group-count">${g.items.length}</span><button class="group-select" data-group="${gi}">全选本组</button></div>` : '';
    return `<div class="tile-group" data-group="${gi}">${head}<div class="group-items">${g.items.map(d => tileHtml(d)).join('')}</div></div>`;
  }).join('');

  area.innerHTML = `
    <div class="browser">
      <div class="browser-bar">
        <div class="browser-crumbs" id="browser-crumbs">${crumbs}</div>
        <div class="browser-actions">
          <label class="drive-switch">盘符 <select id="bar-drive-select" class="drive-select small">${driveOptions(state.currentDrive)}</select></label>
          <button class="act-btn" id="btn-select-all">全选</button>
          <button class="act-btn" id="btn-deselect-all">取消全选</button>
          <button class="act-btn primary" id="btn-import">拷卡</button>
          <button class="act-btn next-step" id="btn-next-step">下一步</button>
        </div>
      </div>
      <div class="browser-toolbar">
        <span class="tb-label">排列</span>
        <select id="sort-by" class="tb-select">
          <option value="name" ${state.sortBy === 'name' ? 'selected' : ''}>名称</option>
          <option value="date" ${state.sortBy === 'date' ? 'selected' : ''}>修改日期</option>
          <option value="type" ${state.sortBy === 'type' ? 'selected' : ''}>类型</option>
          <option value="size" ${state.sortBy === 'size' ? 'selected' : ''}>大小</option>
        </select>
        <button class="tb-order" id="sort-order" title="${state.sortAsc ? '当前升序，点击改降序' : '当前降序，点击改升序'}">${state.sortAsc ? '↑ 升序' : '↓ 降序'}</button>
        <span class="tb-sep"></span>
        <span class="tb-label">分组</span>
        <select id="group-by" class="tb-select">
          <option value="none" ${state.groupBy === 'none' ? 'selected' : ''}>无</option>
          <option value="name" ${state.groupBy === 'name' ? 'selected' : ''}>名称</option>
          <option value="date" ${state.groupBy === 'date' ? 'selected' : ''}>修改日期</option>
          <option value="type" ${state.groupBy === 'type' ? 'selected' : ''}>类型</option>
          <option value="size" ${state.groupBy === 'size' ? 'selected' : ''}>大小</option>
          ${state.customGroups.length ? `<option value="custom" ${state.groupBy === 'custom' ? 'selected' : ''}>AI 分组</option>` : ''}
        </select>
        ${state.groupBy === 'custom' ? `<span class="tb-hint">AI 已分 ${state.customGroups.length} 组，可直接点组头「全选本组」</span>` : ''}
      </div>
      <div class="browser-grid" id="browser-grid">${tiles || '<div class="empty-hint">此文件夹为空</div>'}</div>
    </div>
  `;

  area.querySelectorAll('.crumb').forEach(el => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.idx);
      state.crumbStack = state.crumbStack.slice(0, idx + 1);
      state.selected.clear();
      state.anchorPath = '';
      loadDirectory(state.crumbStack[idx].path);
    });
  });

  $('#bar-drive-select').addEventListener('change', (e) => switchDrive(e.target.value));

  // 排序/分组控件
  $('#sort-by').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    renderBrowser($('#main-content'), state.browseItems);
  });
  $('#sort-order').addEventListener('click', () => {
    state.sortAsc = !state.sortAsc;
    renderBrowser($('#main-content'), state.browseItems);
  });
  $('#group-by').addEventListener('change', async (e) => {
    state.groupBy = e.target.value;
    renderBrowser($('#main-content'), state.browseItems);
  });
  // 分组头点击折叠/展开（仿 Windows）
  area.querySelectorAll('.group-head').forEach(head => {
    head.addEventListener('click', (e) => {
      if (e.target.closest('.group-select')) return;
      const body = head.nextElementSibling;
      const collapsed = body.classList.toggle('collapsed');
      head.querySelector('.group-toggle').textContent = collapsed ? '▸' : '▾';
    });
  });
  area.querySelectorAll('.group-select').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleGroupSelection(Number(btn.dataset.group));
    });
  });

  const grid = area.querySelector('#browser-grid');

  area.querySelectorAll('.tile').forEach(el => {
    const path = el.dataset.path;
    const isDir = el.dataset.dir === 'true';

    // 点选框：单击切换单个；Shift 连选；Ctrl 保留并切换
    el.querySelectorAll('.tile-check:not(.imported)').forEach(check => {
      check.addEventListener('click', (e) => {
        e.stopPropagation();
        const p = check.dataset.checkPath;
        if (e.shiftKey && state.anchorPath) {
          selectTileRange(grid, findTileByPath(grid, state.anchorPath), el);
        } else if (state.selected.has(p)) {
          state.selected.delete(p);
        } else {
          state.selected.add(p);
        }
        state.anchorPath = p;
        refreshSelection();
      });
    });

    // 选择只能通过点选框完成；点击大图标本身不改变选择状态

    // 双击：文件夹进入，文件打开（合并项默认打开 jpg）
    el.addEventListener('dblclick', () => {
      if (isDir) {
        state.crumbStack.push({ name: basename(path), path: path });
        clearTileSelection();
        loadDirectory(path);
      } else {
        OpenFile(path).catch(err => console.error('打开失败', err));
      }
    });
  });

  // 鼠标框选：从空白处按下拖动，实时选中相交的条目
  if (grid) {
    grid.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('.tile') || e.target.closest('.group-head')) return;
      const box = document.createElement('div');
      box.className = 'marquee';
      document.body.appendChild(box);
      marqueeState = {
        box,
        startX: e.clientX,
        startY: e.clientY,
        base: new Set(state.selected), // 框选只追加，不影响之前的选择
      };
      document.body.classList.add('marquee-active');
      e.preventDefault();
    });
  }

  $('#btn-select-all').addEventListener('click', () => {
    display.forEach(d => {
      if (d.kind === 'merged') {
        if (!state.importedNames.has(basename(d.raw.path))) state.selected.add(d.raw.path);
        if (!state.importedNames.has(basename(d.jpg.path))) state.selected.add(d.jpg.path);
      } else {
        const it = d.item;
        if (!it.isDir && !state.importedNames.has(basename(it.path))) state.selected.add(it.path);
      }
    });
    refreshSelection();
  });
  $('#btn-deselect-all').addEventListener('click', () => {
    clearTileSelection();
    refreshSelection();
  });
  $('#btn-import').addEventListener('click', doImport);
  $('#btn-next-step').addEventListener('click', async () => {
    // 直接进入筛选阶段（不再弹出储存卡提示弹窗）
    await enterFilterStage();
  });

  // 列表已显示，异步加载缩略图（不阻塞界面）
  if (grid) loadThumbnails(grid);
  updateGroupSelectLabels();
}

// 当前阶段对应的选中集合：拷卡页 / 筛选页完全独立
function activeSelection() {
  return state.currentStage === 1 ? state.filterSelected : state.selected;
}

function refreshSelection() {
  // 筛选页：已筛选的照片不可再被选上——从选中集合中剔除其路径。
  // 这是所有选中入口（点击/Ctrl+A/全选/框选/AI/启动恢复）的统一拦截点。
  if (state.currentStage === 1 && state.filteredIds.size > 0) {
    Array.from(state.filterSelected).forEach(p => {
      if (isPathFiltered(p)) state.filterSelected.delete(p);
    });
  }
  // 全局同步点选框；按当前阶段取对应集合，两个页面选中互不干扰
  const sel = activeSelection();
  document.querySelectorAll('.tile-check').forEach(check => {
    if (check.classList.contains('imported')) {
      check.classList.add('checked');
      return;
    }
    check.classList.toggle('checked', sel.has(check.dataset.checkPath));
  });
  updateGroupSelectLabels();
  // 左侧缩略图右下角方框实时跟随选择状态（勾 / 连拍组选中张数）
  refreshUnitChecks();
  // 点选状态变化后：更新实时进度并自动持久化（拷卡页 selected / 筛选页 filterSelected）
  updateLiveProgress();
  schedulePersist();
}

// 实时刷新左侧缩略图右下角选择方框，不重建列表（保留滚动位置与已加载的缩略图）。
// 任何选择状态变化都经 refreshSelection() 汇总到这里。
function refreshUnitChecks() {
  if (state.currentStage !== 1) return;
  const list = $('#filter-thumbs');
  if (!list) return;
  const sel = activeSelection();
  list.querySelectorAll('.unit-check').forEach(box => {
    const i = Number(box.dataset.unitCheck);
    const u = state.filterUnits[i];
    if (!u) return;
    // 已筛选的单元：固定绿勾、不可再选，直接显示"✓"，忽略选中计数
    if (isUnitAllFiltered(u)) {
      box.classList.add('filtered-locked');
      box.classList.remove('partial');
      box.textContent = '✓';
      box.title = '已筛选，不可再选';
      return;
    }
    let n = 0;
    u.members.forEach(m => displayPaths(m).forEach(p => { if (sel.has(p)) n++; }));
    if (u.members.length > 1) {
      box.textContent = String(n);
      box.classList.toggle('partial', n > 0);
      box.title = `已选 ${n}/${u.members.length} 张，点击切换`;
    } else {
      box.classList.toggle('checked', n > 0);
    }
  });
}

// 通用：把选中文件复制到工作区子目录（拷卡 / 筛选），复用底部进度条与 Toast，无系统弹窗
async function doCopySelected(sources, copyFn, label) {
  try {
    const folder = await copyFn(sources);
    showToast('已' + label + '到工作区文件夹：' + folder, 'success');
    return folder;
  } catch (e) {
    showToast(label + '失败：' + e, 'error');
    return null;
  }
}

async function doImport() {
  if (state.selected.size === 0) {
    showToast('请先选择要拷卡的文件', 'warn');
    return;
  }
  const folder = await doCopySelected(Array.from(state.selected), ImportSelected, '拷卡');
  clearTileSelection(); // 只清拷卡页自己的选中
  if (folder && state.browsePath) {
    // 刷新已拷卡集合并重新渲染，让新拷入的照片显示绿勾
    await loadDirectory(state.browsePath);
  }
}

// 为一个显示条目生成点选框 HTML（筛选页专用）：同名合并项显示 RAW/JPG 两个键，其余一个键。
// 页面上不渲染任何文字，RAW/JPG 仅用左右位置+颜色区分，title 里给提示。
function memberChecksHtml(d, extra) {
  if (!d) return '';
  const extraCls = extra ? ' ' + extra : '';
  const selSet = activeSelection();
  const one = (path, tip, side) => {
    const filtered = isPathFiltered(path);
    const sel = selSet.has(path) && !filtered;
    const cls = ['tile-check', side === 'left' ? 'check-left' : (side === 'right' ? 'check-right' : ''),
      filtered ? 'imported filtered-locked' : (sel ? 'checked' : ''), extraCls.trim()].filter(Boolean).join(' ');
    return `<div class="${cls}" data-check-path="${escapeAttr(path)}" title="${filtered ? '已筛选，不可再选' : tip}"></div>`;
  };
  return d.kind === 'merged'
    ? one(d.raw.path, 'RAW（左）', 'left') + one(d.jpg.path, 'JPG（右）', 'right')
    : one(d.item.path, '点选此照片', 'single');
}

// 统一给容器内所有点选框绑定点击（只切自身，不影响其它已选）
function bindChecks(root) {
  if (!root) return;
  root.querySelectorAll('.tile-check:not(.imported)').forEach(check => {
    if (check.dataset.bound) return;
    check.dataset.bound = '1';
    check.addEventListener('click', (e) => {
      e.stopPropagation();
      const p = check.dataset.checkPath;
      if (!p) return;
      if (state.currentStage === 1 && isPathFiltered(p)) return; // 已筛选不可再选
      const sel = activeSelection();
      if (sel.has(p)) sel.delete(p);
      else sel.add(p);
      state.anchorPath = p;
      refreshSelection();
    });
  });
}

// 是否可显示预览：标准图片 + RAW + 视频（后两者由系统 Shell 取预览图）
function isPreviewable(d) {
  const p = d ? displayPath(d) : '';
  const ext = '.' + (p.split('.').pop() || '').toLowerCase();
  return PREVIEW_EXTS.includes(ext);
}

// 刷新筛选页：左侧单张大图 + 右侧信息/大图/连拍条
function renderPreview() {
  const d = focusDisplay();
  updatePreviewMeta();
  renderThumbList();
  // 右侧中间大图：按窗口可用空间等比全尺寸显示（同系统看图/双击打开），可缩放/拖动
  const stage = $('#filter-image-stage');
  if (stage) {
    if (!d) {
      stage.innerHTML = '';
    } else {
      const p = displayPath(d);
      stage.innerHTML = `
        <div class="zoom-canvas" id="zoom-canvas">
          <div class="zoom-inner" id="zoom-inner">
            <div class="preview-frame">
              <img class="preview-img" src="" alt="${escapeAttr(basename(p))}" draggable="false"/>
            </div>
          </div>
        </div>
        <div class="img-checks">${memberChecksHtml(d, 'preview-check')}</div>
        <div class="zoom-tools">
          <button class="zoom-tool" id="btn-zoom-in" title="放大">＋</button>
          <button class="zoom-tool" id="btn-zoom-out" title="缩小">－</button>
          <button class="zoom-tool" id="btn-zoom-fit" title="适应窗口">⛶</button>
        </div>
      `;
      bindChecks(stage);
      if (isPreviewable(d)) {
        // displayPath 对合并项取 JPG，故大图始终显示 JPG，不显示 RAW
        GetThumbnail(p, 2400).then(dataUrl => {
          const img = stage.querySelector('.preview-img');
          if (img && dataUrl) img.src = dataUrl;
        }).catch(() => {});
      } else {
        const frame = stage.querySelector('.preview-frame');
        if (frame) frame.innerHTML = `<div class="preview-file-icon">${escapeHtml(typeName('.' + (p.split('.').pop() || '')))}</div>`;
      }
      bindZoom(stage);
    }
  }
  // 大图下方：当前连拍组的小图标列表（RAW/JPG 合并显示、可点选、点击切换成员）
  renderFilmstrip();
}

// 左侧：单元缩略图列表（连拍组共用一个图标），点击切换焦点，不改动选择状态
function renderThumbList() {
  const list = $('#filter-thumbs');
  if (!list) return;
  const units = state.filterUnits;
  if (!units.length) { list.innerHTML = ''; return; }
  const sel = activeSelection();
  // 统计一个 unit 内被选中的"张数"（合并项按 JPG/RAW 两个文件分别计）
  const countSelected = (u) => {
    let n = 0;
    u.members.forEach(m => displayPaths(m).forEach(p => { if (sel.has(p)) n++; }));
    return n;
  };
  list.innerHTML = units.map((u, i) => {
    const d = u.members[0];
    const p = displayPath(d);
    const active = i === state.filterUnitIdx;
    const isBurst = u.members.length > 1;
    const badge = isBurst ? `<span class="unit-badge">${u.members.length}</span>` : '';
    const selCount = countSelected(u);
    // 右下角选择方框：单文件显示勾/空白；连拍组显示已选张数/总数
    let checkBox;
    if (isUnitAllFiltered(u)) {
      checkBox = `<div class="unit-check filtered-locked" data-unit-check="${i}" title="已筛选，不可再选">✓</div>`;
    } else if (isBurst) {
      checkBox = `<div class="unit-check burst ${selCount > 0 ? 'partial' : ''}" data-unit-check="${i}" title="已选 ${selCount}/${u.members.length} 张，点击切换">${selCount}</div>`;
    } else {
      const checked = selCount > 0 ? 'checked' : '';
      checkBox = `<div class="unit-check single ${checked}" data-unit-check="${i}" title="点击选择/取消"></div>`;
    }
    return `<div class="unit-thumb ${active ? 'active' : ''}" data-unit="${i}" data-thumb="${escapeAttr(p)}" data-img="${isPreviewable(d)}" title="${escapeAttr(basename(p))}">
      <div class="unit-thumb-img"><div class="tile-icon file-icon">${isPreviewable(d) ? '🖼️' : '📄'}</div></div>
      ${badge}
      ${isUnitFiltered(d) ? '<span class="unit-filtered" title="已筛选">✓ 已筛选</span>' : ''}
      ${checkBox}
    </div>`;
  }).join('');
  const doFocus = (i, el) => {
    const u = state.filterUnits[i];
    if (!u) return;
    if (i === state.filterUnitIdx && u.members.length > 1) {
      // 再次点击已激活的连拍组：循环浏览组内成员
      state.filterMemberIdx = (state.filterMemberIdx + 1) % u.members.length;
    } else {
      state.filterUnitIdx = i;
      state.filterMemberIdx = 0;
    }
    state.previewPath = focusPath();
    state.imageZoom = 1; state.imagePanX = 0; state.imagePanY = 0;
    renderPreview();
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  };
  list.querySelectorAll('.unit-thumb').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.unit-check')) return; // 点方框不切换焦点
      doFocus(Number(el.dataset.unit), el);
    });
  });
  // 右下角方框：整组（单文件即其自身）选择/取消，合并项 RAW+JPG 一起切
  list.querySelectorAll('.unit-check').forEach(box => {
    box.addEventListener('click', (e) => {
      e.stopPropagation();
      const i = Number(box.dataset.unitCheck);
      const u = state.filterUnits[i];
      if (!u) return;
      if (isUnitAllFiltered(u)) return; // 已筛选：绿勾锁定，不可再选
      const paths = [];
      u.members.forEach(m => displayPaths(m).forEach(p => { if (!isPathFiltered(p)) paths.push(p); }));
      if (!paths.length) return;
      const s = activeSelection();
      const allOn = paths.length > 0 && paths.every(p => s.has(p));
      paths.forEach(p => { if (allOn) s.delete(p); else s.add(p); });
      // refreshSelection 内已实时同步所有点选框与左侧方框，无需整体重绘
      refreshSelection();
    });
  });
  // 缩略图按需加载：只加载进入可视区域的图标，避免一次性排队加载全部导致卡顿；
  // 当前焦点项无条件优先加载，实现「看哪张优先放哪张」。
  if (thumbObserver) { thumbObserver.disconnect(); thumbObserver = null; }
  const loadOne = (el) => {
    if (el.dataset.loaded === '1') return;
    el.dataset.loaded = '1';
    if (el.dataset.img !== 'true') return;
    const p = el.dataset.thumb;
    GetThumbnail(p, 320).then(dataUrl => {
      const box = el.querySelector('.unit-thumb-img');
      if (box && dataUrl && box.isConnected) box.innerHTML = `<img src="${dataUrl}" draggable="false"/>`;
    }).catch(() => { el.dataset.loaded = ''; });
  };
  if (typeof IntersectionObserver !== 'undefined') {
    thumbObserver = new IntersectionObserver((entries) => {
      entries.forEach(en => {
        if (en.isIntersecting) { loadOne(en.target); thumbObserver.unobserve(en.target); }
      });
    }, { root: list, rootMargin: '200px' });
    list.querySelectorAll('.unit-thumb').forEach(el => thumbObserver.observe(el));
  } else {
    list.querySelectorAll('.unit-thumb').forEach(el => loadOne(el));
  }
  // 当前焦点项优先加载（即使因滚动暂不可见）
  const activeEl = list.querySelector('.unit-thumb.active');
  if (activeEl) loadOne(activeEl);
}

// 右侧大图：默认适应窗口全尺寸显示；滚轮/按钮缩放、拖动平移、双击复位——与系统看图一致
function bindZoom(stage) {
  const canvas = stage.querySelector('#zoom-canvas');
  const inner = stage.querySelector('#zoom-inner');
  if (!canvas || !inner) return;
  const apply = () => { inner.style.transform = `translate(${state.imagePanX}px, ${state.imagePanY}px) scale(${state.imageZoom})`; };
  apply();
  // 以画布中心为基准缩放（按钮用），factor>1 放大
  const zoomByCenter = (factor) => {
    const old = state.imageZoom;
    const next = Math.min(32, Math.max(0.1, old * factor));
    state.imagePanX *= (next / old);
    state.imagePanY *= (next / old);
    state.imageZoom = next;
    apply();
  };
  // 以指针为基准缩放（滚轮用）
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left - rect.width / 2;
    const cy = e.clientY - rect.top - rect.height / 2;
    const old = state.imageZoom;
    const next = Math.min(32, Math.max(0.1, old * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    state.imagePanX = cx - (cx - state.imagePanX) * (next / old);
    state.imagePanY = cy - (cy - state.imagePanY) * (next / old);
    state.imageZoom = next;
    apply();
  }, { passive: false });
  // 缩放按钮
  const btnIn = stage.querySelector('#btn-zoom-in');
  const btnOut = stage.querySelector('#btn-zoom-out');
  const btnFit = stage.querySelector('#btn-zoom-fit');
  if (btnIn) btnIn.addEventListener('click', (e) => { e.stopPropagation(); zoomByCenter(1.25); });
  if (btnOut) btnOut.addEventListener('click', (e) => { e.stopPropagation(); zoomByCenter(1 / 1.25); });
  if (btnFit) btnFit.addEventListener('click', (e) => {
    e.stopPropagation();
    state.imageZoom = 1; state.imagePanX = 0; state.imagePanY = 0; apply();
  });
  let dragging = false, startX = 0, startY = 0, baseX = 0, baseY = 0;
  canvas.addEventListener('mousedown', (e) => {
    if (e.target.closest('.tile-check') || e.target.closest('.zoom-tools')) return;
    dragging = true; startX = e.clientX; startY = e.clientY;
    baseX = state.imagePanX; baseY = state.imagePanY;
    canvas.classList.add('dragging');
    e.preventDefault();
  });
  window.addEventListener('mousemove', onZoomMove);
  window.addEventListener('mouseup', onZoomUp);
  function onZoomMove(e) {
    if (!dragging) return;
    state.imagePanX = baseX + (e.clientX - startX);
    state.imagePanY = baseY + (e.clientY - startY);
    apply();
  }
  function onZoomUp() {
    if (!dragging) return;
    dragging = false;
    canvas.classList.remove('dragging');
    window.removeEventListener('mousemove', onZoomMove);
    window.removeEventListener('mouseup', onZoomUp);
  }
  // 双击：用系统默认程序打开当前浏览的照片（同资源管理器中双击）
  canvas.addEventListener('dblclick', (e) => {
    if (e.target.closest('.tile-check') || e.target.closest('.zoom-tools')) return;
    const d = focusDisplay();
    if (!d) return;
    const p = displayPath(d);
    if (!p) return;
    OpenFile(p).catch(err => showToast('打开失败：' + err, 'error'));
  });
}

function updatePreviewMeta() {
  const meta = $('#filter-info-body');
  if (!meta) return;
  const d = focusDisplay();
  const path = d ? displayPath(d) : '';
  if (!path) { meta.innerHTML = '<div class="meta-row meta-err">未选择照片</div>'; return; }
  const info = state.photoInfos[path];
  const rows = [];
  if (info && !info.error) {
    const add = (k, v) => { if (v) rows.push(`<div class="meta-row"><span class="meta-k">${k}</span><span class="meta-v">${escapeHtml(v)}</span></div>`); };
    add('ISO', info.iso ? String(info.iso) : '');
    add('快门', info.shutter);
    add('光圈', info.aperture);
    add('相机', info.camera);
    add('镜头', info.lens);
    add('焦距', info.focalLength);
    add('拍摄时间', info.dateTime);
    add('曝光补偿', info.exposureBias);
  } else if (info && info.error) {
    rows.push(`<div class="meta-row meta-err">未读取到拍摄参数</div>`);
  } else {
    rows.push(`<div class="meta-row meta-err">正在读取拍摄参数…</div>`);
  }
  const it = d && d.kind === 'single' ? d.item : (d && d.kind === 'merged' ? d.jpg : null);
  if (it) {
    rows.push(`<div class="meta-row"><span class="meta-k">名称</span><span class="meta-v">${escapeHtml(it.name || basename(path))}</span></div>`);
    rows.push(`<div class="meta-row"><span class="meta-k">类型</span><span class="meta-v">${escapeHtml(typeName(it.ext))}</span></div>`);
    if (it.size) rows.push(`<div class="meta-row"><span class="meta-k">大小</span><span class="meta-v">${(it.size / 1048576).toFixed(2)} MB</span></div>`);
  }
  meta.innerHTML = `<div class="meta-grid">${rows.join('')}</div>`;
}

// 下方：当前连拍组的成员小图标（每个可点选，合并项两个键）
function renderFilmstrip() {
  const strip = $('#filter-filmstrip');
  const cnt = $('#filter-filmstrip-count');
  if (!strip) return;
  const unit = focusUnit();
  if (!unit) { strip.innerHTML = ''; if (cnt) cnt.textContent = ''; return; }
  if (cnt) cnt.textContent = '';
  strip.innerHTML = unit.members.map((d, i) => {
    const p = displayPath(d);
    return `<div class="film-thumb-item ${i === state.filterMemberIdx ? 'active' : ''}" data-member="${i}" title="${escapeAttr(basename(p))}">
      <div class="film-thumb-img"><div class="tile-icon file-icon">${isPreviewable(d) ? '🖼️' : '📄'}</div></div>
      ${isUnitFiltered(d) ? '<span class="unit-filtered" title="已筛选">✓</span>' : ''}
      ${memberChecksHtml(d)}
    </div>`;
  }).join('');
  strip.querySelectorAll('.film-thumb-item').forEach(el => {
    const i = Number(el.dataset.member);
    el.addEventListener('click', (e) => {
      if (e.target.closest('.tile-check')) return;
      state.filterMemberIdx = i;
      state.previewPath = focusPath();
      renderPreview();
    });
  });
  bindChecks(strip);
  strip.querySelectorAll('.film-thumb-item').forEach(el => {
    const i = Number(el.dataset.member);
    const d = unit.members[i];
    if (!isPreviewable(d)) return;
    const p = displayPath(d);
    GetThumbnail(p, 220).then(dataUrl => {
      const holder = el.querySelector('.film-thumb-img');
      if (holder && dataUrl && holder.isConnected) holder.innerHTML = `<img src="${dataUrl}" draggable="false"/>`;
    }).catch(() => {});
  });
}

function renderFilterView(area) {
  area.innerHTML = `
    <div class="filter-view ${state.previewOpen ? '' : 'preview-closed'}">
      <div class="filter-bar">
        <div class="filter-actions">
          <button class="act-btn next-step" id="btn-back-step">上一步</button>
          <span class="filter-bar-sep"></span>
          <button class="icon-btn" id="btn-filter-prev" title="上一张（←）">‹</button>
          <button class="icon-btn" id="btn-filter-next" title="下一张（→）">›</button>
          <button class="icon-btn" id="btn-filter-prev-group" title="上一组（Shift+←）">⇤</button>
          <button class="icon-btn" id="btn-filter-next-group" title="下一组（Shift+→）">⇥</button>
        </div>
        <div class="browser-actions">
          <button class="act-btn" id="btn-filter-select-all">全选</button>
          <button class="act-btn" id="btn-filter-deselect-all">取消全选</button>
          <button class="act-btn primary" id="btn-do-filter">筛选</button>
          <button class="act-btn next-step" id="btn-filter-next-step">下一步</button>
        </div>
      </div>
      <div class="filter-body">
        <div class="filter-thumbs" id="filter-thumbs"></div>
        <div class="preview-pane" id="preview-pane">
          <button class="preview-close" id="btn-preview-close" title="关闭预览区">×</button>
          <div class="filter-info" id="filter-info"><div class="filter-info-body" id="filter-info-body"></div></div>
          <div class="preview-stage" id="filter-image-stage"></div>
          <div class="filter-filmstrip" id="filter-filmstrip-wrap">
            <div class="filmstrip" id="filter-filmstrip"></div>
          </div>
        </div>
        <button class="preview-reopen" id="btn-open-preview" title="打开预览区">◧</button>
      </div>
    </div>
  `;

  $('#btn-back-step').addEventListener('click', backToCopyStage);
  $('#btn-filter-prev').addEventListener('click', () => filterStep(-1, false));
  $('#btn-filter-next').addEventListener('click', () => filterStep(1, false));
  $('#btn-filter-prev-group').addEventListener('click', () => filterStep(-1, true));
  $('#btn-filter-next-group').addEventListener('click', () => filterStep(1, true));
  $('#btn-filter-select-all').addEventListener('click', () => {
    state.filterItems.forEach(it => { if (!isPathFiltered(it.path)) state.filterSelected.add(it.path); });
    refreshSelection();
  });
  $('#btn-filter-deselect-all').addEventListener('click', () => {
    state.filterSelected.clear();
    refreshSelection();
  });
  $('#btn-do-filter').addEventListener('click', doFilter);
  $('#btn-filter-next-step').addEventListener('click', async () => {
    // 进入下一阶段：重命名（加载工作区筛选文件夹）
    await enterRenameStage();
  });
  $('#btn-preview-close').addEventListener('click', closePreview);
  $('#btn-open-preview').addEventListener('click', openPreview);

  renderPreview();
  refreshSelection();
}

async function doFilter() {
  if (state.filterSelected.size === 0) {
    showToast('请先选择要筛选的照片', 'warn');
    return;
  }
  // 点击筛选时，把本次筛选照片的稳定标识（大小_修改时间）写入工作区 json。
  // 不含文件名，重命名筛选文件夹后仍能匹配，标志不消失。
  const pathToItem = new Map();
  (state.filterItems || []).forEach(it => pathToItem.set(it.path, it));
  let recorded = 0;
  state.filterSelected.forEach(p => {
    const it = pathToItem.get(p);
    const id = it ? stableId(it) : '';
    if (id && !state.filteredIds.has(id)) { state.filteredIds.add(id); recorded++; }
  });
  if (recorded > 0) await persistProgress(); // 立即落盘，不依赖防抖
  await doCopySelected(Array.from(state.filterSelected), FilterSelected, '筛选');
  state.filterSelected.clear();
  refreshSelection();
}

function closePreview() {
  state.previewOpen = false;
  renderMainArea();
}
function openPreview() {
  state.previewOpen = true;
  renderMainArea();
}

// ---------- 工具 ----------
function basename(p) {
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] || p;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(s) { return escapeHtml(s); }

// 把 AI 回复里的 Markdown 渲染成正常排版（不依赖外部库）
function inlineMd(s) {
  let out = escapeHtml(s);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return out;
}

function renderMarkdown(src) {
  const text = String(src || '');
  const codeBlocks = [];
  const prepared = text.replace(/```([\s\S]*?)```/g, (_, code) => {
    const key = '\u0000CODE' + codeBlocks.length + '\u0000';
    codeBlocks.push('<pre><code>' + escapeHtml(code.replace(/^[\r\n]+|[\r\n]+$/g, '')) + '</code></pre>');
    return key;
  });
  const lines = prepared.split(/\r?\n/);
  const out = [];
  let i = 0;
  const rowCells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

  while (i < lines.length) {
    const line = lines[i];
    const cb = line.match(/^\u0000CODE(\d+)\u0000$/);
    if (cb) { out.push(codeBlocks[Number(cb[1])]); i++; continue; }
    if (/^\s*$/.test(line)) { i++; continue; }

    // 表格
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|[\s:\-|]+\|\s*$/.test(lines[i + 1])) {
      const head = rowCells(line);
      let html = '<table><thead><tr>' + head.map(c => '<th>' + inlineMd(c) + '</th>').join('') + '</tr></thead><tbody>';
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = rowCells(lines[i]);
        html += '<tr>' + cells.map(c => '<td>' + inlineMd(c) + '</td>').join('') + '</tr>';
        i++;
      }
      out.push(html + '</tbody></table>');
      continue;
    }

    // 标题
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = Math.min(4, h[1].length + 2);
      out.push('<h' + level + '>' + inlineMd(h[2]) + '</h' + level + '>');
      i++;
      continue;
    }

    // 引用
    if (/^\s*>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(inlineMd(lines[i].replace(/^\s*>\s?/, '')));
        i++;
      }
      out.push('<blockquote>' + quote.join('<br/>') + '</blockquote>');
      continue;
    }

    // 无序列表
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push('<li>' + inlineMd(lines[i].replace(/^\s*[-*+]\s+/, '')) + '</li>');
        i++;
      }
      out.push('<ul>' + items.join('') + '</ul>');
      continue;
    }

    // 有序列表
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push('<li>' + inlineMd(lines[i].replace(/^\s*\d+\.\s+/, '')) + '</li>');
        i++;
      }
      out.push('<ol>' + items.join('') + '</ol>');
      continue;
    }

    // 分隔线
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push('<hr/>');
      i++;
      continue;
    }

    // 普通段落
    const para = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^\s*[|#>\-*+]\s?/.test(lines[i]) && !/^\s*\d+\.\s+/.test(lines[i]) && !/^\u0000CODE/.test(lines[i])) {
      para.push(inlineMd(lines[i]));
      i++;
    }
    if (para.length) out.push('<p>' + para.join('<br/>') + '</p>');
    else { i++; }
  }
  return out.join('');
}

// 应用内提示：取代所有系统弹窗，不阻塞操作
let toastTimer = null;
function showToast(message, type = 'info') {
  const box = $('#toast');
  if (!box) return;
  box.textContent = String(message);
  box.className = 'toast show ' + (type === 'success' ? 'ok' : type === 'error' ? 'err' : type === 'warn' ? 'warn' : 'info');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 3200);
}

// 拷卡进度条（Go 后端通过事件实时上报）
let copyProgressTimer = null;
EventsOn('copy-progress', (p) => {
  const bar = $('#copy-progress');
  const fill = $('#copy-progress-fill');
  if (!bar || !fill) return;
  bar.classList.add('active');
  const percent = Math.max(0, Math.min(100, Number(p && p.percent) || 0));
  fill.style.width = percent + '%';
  clearTimeout(copyProgressTimer);
  if (p && p.done) {
    copyProgressTimer = setTimeout(() => {
      bar.classList.remove('active');
      fill.style.width = '0%';
    }, 900);
  }
});

// ---------- AI 对话栏 ----------
function renderAiMessages() {
  const box = $('#ai-messages');
  if (!box) return;
  if (!state.aiMessages.length) {
    box.innerHTML = `<div class="ai-welcome">你好，我有操作这台电脑的完全权限。<br/>我会自己遍历文件夹找照片、读取 ISO/快门/光圈/机型等拍摄参数、查看画面识别内容，并由我自己决定怎么分组（分几组、每组叫什么名字，都由我按画面或拍摄信息判断，程序里没有预设分组规则）。直接用自然语言描述目标即可，例如「按 ISO 具体数值分组」「有鸟的和没鸟的分开」「按拍摄日期分」。</div>`;
    return;
  }
  box.innerHTML = state.aiMessages.map(m => {
    const cls = m.role === 'user' ? 'user' : 'assistant';
    let trailHtml = '';
    if (m.trail && m.trail.length) {
      trailHtml = `<div class="ai-trail">${m.trail.map(t => `<div class="ai-trail-item">› ${escapeHtml(t)}</div>`).join('')}</div>`;
    }
    const body = m.role === 'user' ? escapeHtml(m.content) : renderMarkdown(m.content);
    return `<div class="ai-msg ${cls}"><div class="ai-msg-text">${trailHtml}${body}</div></div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}

function setAiOpen(open) {
  const wb = $('#workbench');
  if (open) {
    wb.classList.add('ai-open');
    renderAiMessages();
    setTimeout(() => $('#ai-input').focus(), 50);
  } else {
    wb.classList.remove('ai-open');
  }
}

// 拖动分隔条调整 AI 面板宽度（VSCode Copilot 式）
function initAiSplitter() {
  const splitter = $('#ai-splitter');
  let dragging = false;
  splitter.addEventListener('mousedown', (e) => {
    dragging = true;
    document.body.classList.add('resizing-ai');
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const wb = $('#workbench');
    const rect = wb.getBoundingClientRect();
    let width = rect.right - e.clientX;
    width = Math.max(280, Math.min(width, rect.width - 360));
    wb.style.setProperty('--ai-width', width + 'px');
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('resizing-ai');
    renderBrowser($('#main-content'), state.browseItems); // 主区域宽度变化后重排缩略图
  });
}

// 把 AI 动作应用到程序状态，并让界面（点选框/绿勾）体现
async function applyAiActions(actions) {
  if (!actions || !actions.length) return;
  const aiSel = activeSelection();
  for (const act of actions) {
    switch (act.type) {
      case 'selectPhotos':
        (act.paths || []).forEach(p => { if (!(state.currentStage === 1 && isPathFiltered(p))) aiSel.add(p); });
        break;
      case 'selectAll': {
        const items = state.currentStage === 1 ? state.filterItems : state.browseItems;
        (items || []).forEach(it => {
          if (!it.isDir && !state.importedNames.has(basename(it.path)) && !(state.currentStage === 1 && isPathFiltered(it.path))) aiSel.add(it.path);
        });
        break;
      }
      case 'clearSelection':
        aiSel.clear();
        break;
      case 'setGroup':
        state.groupBy = act.groupBy || 'none';
        break;
      case 'setGroups': {
        const groups = (act.groups || []).filter(g => g && g.name && (g.paths || []).length);
        state.customGroups = groups.map(g => ({ name: g.name, paths: g.paths.slice() }));
        state.groupBy = groups.length ? 'custom' : 'none';
        break;
      }
      case 'switchDrive':
        openDrive(act.drive + ':');
        break;
      case 'openFolder':
        state.crumbStack.push({ name: basename(act.path), path: act.path });
        clearTileSelection();
        await loadDirectory(act.path);
        break;
      case 'import':
        await doImport();
        break;
      case 'renameFiles': {
        // AI 指定的逐项重命名：pairs = [{path, newName}]
        const pairs = (act.pairs || []).filter(p => p && p.path && p.newName).map(p => ({ path: p.path, newName: p.newName }));
        if (pairs.length) {
          try {
            const res = await RenameFiles(pairs);
            showToast('AI 已重命名 ' + res.success + ' 张' + (res.failed ? '，' + res.failed + ' 个失败' : ''), res.failed ? 'warn' : 'success');
          } catch (e) { showToast('AI 重命名失败：' + e, 'error'); }
        }
        break;
      }
      case 'autoRename': {
        // AI 触发的自动重命名：按拍摄时间连续编号，位数自动按文件数计算
        const dir = act.path || state.renameLoadedPath;
        const digits = act.digits || 0; // 后端忽略该值，自动按单元数计算位数
        if (dir) {
          try {
            const res = await AutoRename(dir, digits);
            showToast('AI 已按时间重命名 ' + res.success + ' 张', res.failed ? 'warn' : 'success');
          } catch (e) { showToast('AI 自动重命名失败：' + e, 'error'); }
        }
        break;
      }
    }
  }
  // 刷新当前页面的点选框状态
  if (state.currentStage === 1) {
    renderMainArea();
  } else if (state.currentStage === 2) {
    await loadRenameFolder();
  } else if (state.currentDrive && state.browsePath) {
    renderBrowser($('#main-content'), state.browseItems);
    refreshSelection();
  }
}

async function sendAiMessage() {
  if (state.aiBusy) return;
  const input = $('#ai-input');
  const text = input.value.trim();
  if (!text) return;
  const key = (state.appPaths.deepSeekKey || '').trim();
  if (!key) {
    showToast('请先在设置里填写 DeepSeek API Key', 'warn');
    return;
  }
  input.value = '';
  state.aiMessages.push({ role: 'user', content: text });
  state.aiMessages.push({ role: 'assistant', content: '（正在遍历、识图并操作…）' });
  renderAiMessages();
  state.aiBusy = true;
  $('#ai-send').disabled = true;

  // 构造当前程序上下文
  const stage = state.currentStage;
  const inFilter = stage === 1;
  const inRename = stage === 2;
  // 重命名阶段：把合并项的每条真实路径都列给 AI（RAW/JPG 都在），便于逐项重命名
  let ctxFiles;
  let ctxBrowsePath;
  let ctxSelected;
  if (inRename) {
    ctxBrowsePath = state.renameLoadedPath;
    ctxFiles = [];
    state.renameItems.forEach(d => displayPaths(d).forEach(p => {
      ctxFiles.push({ name: basename(p), path: p, ext: '.' + (p.split('.').pop() || '').toLowerCase(), isDir: false });
    }));
    ctxSelected = Array.from(state.renameSelected);
  } else {
    ctxBrowsePath = inFilter ? state.filterLoadedPath : state.browsePath;
    ctxFiles = (state.filterItems && inFilter ? state.filterItems : state.browseItems || []).map(it => ({ name: it.name, path: it.path, ext: it.ext, isDir: it.isDir }));
    ctxSelected = Array.from(activeSelection());
  }
  const ctx = {
    stage: stage,
    drive: state.currentDrive || '',
    browsePath: ctxBrowsePath,
    files: ctxFiles,
    selected: ctxSelected,
    imported: Array.from(state.importedNames),
    rawFormat: (state.appPaths.rawFormat || ''),
    workspace: (state.appPaths.workspace || ''),
    groupBy: state.groupBy || 'none',
    groups: (state.customGroups || []).map(g => ({ name: g.name, paths: g.paths })),
  };
  // 传给后端的对话历史不含「思考中」占位
  const history = state.aiMessages.slice(0, -1).map(m => ({
    role: m.role, content: m.content,
  }));

  try {
    const result = await AIChat(history, ctx);
    state.aiMessages[state.aiMessages.length - 1] = {
      role: 'assistant',
      content: result.reply || '（已完成）',
      trail: result.trail || [],
    };
    renderAiMessages();
    await applyAiActions(result.actions);
  } catch (e) {
    state.aiMessages[state.aiMessages.length - 1] = { role: 'assistant', content: '请求失败：' + (e && e.message ? e.message : e) };
    renderAiMessages();
  } finally {
    state.aiBusy = false;
    $('#ai-send').disabled = false;
    $('#ai-input').focus();
  }
}

$('#ai-toggle').addEventListener('click', () => setAiOpen(!$('#workbench').classList.contains('ai-open')));
$('#ai-close').addEventListener('click', () => setAiOpen(false));
// 关于作者：用系统默认浏览器打开作者主页
const AUTHOR_URL = 'https://wbapp-boaazk4klmifyennlaedlt.app.workbuddy.host/?sharecode=XTK5332ASW';
$('#btn-about-author').addEventListener('click', () => {
  OpenExternalURL(AUTHOR_URL).catch(err => showToast('打开网页失败：' + err, 'error'));
});
// 捐款：弹出二维码图片（图片已随程序打包，路径稳定）
$('#btn-donate').addEventListener('click', () => {
  $('#donate-modal').classList.add('show');
});
$('#btn-donate-close').addEventListener('click', () => {
  $('#donate-modal').classList.remove('show');
});
$('#ai-send').addEventListener('click', sendAiMessage);
initAiSplitter();
$('#ai-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendAiMessage();
  }
});

// ---------- 设置下拉 ----------
$('#btn-settings').addEventListener('click', (e) => {
  e.stopPropagation();
  $('#settings-menu').classList.toggle('show');
});
document.addEventListener('click', () => {
  $('#settings-menu').classList.remove('show');
});

// ---------- head 按钮 ----------
function renderAppButtons() {
  const box = $('#head-apps');
  let html = '';
  if (state.appPaths.ps) html += `<button class="head-item app-launch" data-app="ps">PS</button>`;
  if (state.appPaths.lr) html += `<button class="head-item app-launch" data-app="lr">LR</button>`;
  const customApps = Array.isArray(state.appPaths.customApps) ? state.appPaths.customApps : [];
  for (const app of customApps) {
    if (!app.name || !app.path) continue;
    html += `<button class="head-item app-launch custom-app" data-app="custom:${escapeAttr(app.name)}" title="${escapeAttr(app.path)}">${escapeHtml(app.name)}</button>`;
  }
  box.innerHTML = html;
  box.querySelectorAll('.app-launch').forEach(btn => {
    btn.addEventListener('click', async () => {
      try { await OpenApp(btn.dataset.app); } catch (e) { showToast('打开失败：' + e, 'error'); }
    });
  });
}

// ---------- 地址弹窗 ----------
const appLabels = { ps: 'PS', lr: 'LR', workspace: '工作区' };
const appStoredValues = () => ({
  ps: state.appPaths.ps,
  lr: state.appPaths.lr,
  workspace: state.appPaths.workspace,
  deepseek: state.appPaths.deepSeekKey,
});

document.querySelectorAll('.settings-menu-item[data-app]').forEach(item => {
  item.addEventListener('click', (e) => {
    e.stopPropagation();
    state.editingApp = item.dataset.app;
    const label = appLabels[state.editingApp];
    $('#app-modal-title').textContent = state.editingApp === 'workspace' ? '选择工作区' : label + '连接';
    $('#app-path-label').textContent = state.editingApp === 'workspace' ? '工作区地址' : label + ' 地址（可执行程序路径）';
    $('#app-path-input').type = 'text';
    $('#app-path-input').placeholder = '输入可执行程序地址';
    $('#app-path-input').value = appStoredValues()[state.editingApp] || '';
    $('#app-modal').classList.add('show');
    $('#settings-menu').classList.remove('show');
  });
});

$('#btn-app-cancel').addEventListener('click', () => {
  $('#app-modal').classList.remove('show');
});
$('#btn-app-confirm').addEventListener('click', async () => {
  const path = $('#app-path-input').value.trim();
  try {
    state.appPaths = await SetAppPath(state.editingApp, path);
    $('#app-modal').classList.remove('show');
    renderAppButtons();
  } catch (e) {
    showToast('保存失败：' + e, 'error');
  }
});

// ---------- RAW 格式弹窗 ----------
document.querySelector('.settings-menu-item[data-setting="rawformat"]').addEventListener('click', (e) => {
  e.stopPropagation();
  const cur = new Set((state.appPaths.rawFormat || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean));
  document.querySelectorAll('#raw-options input[name="rawfmt"]').forEach(r => {
    r.checked = cur.has(r.value.toUpperCase());
  });
  $('#raw-modal').classList.add('show');
  $('#settings-menu').classList.remove('show');
});
$('#btn-raw-cancel').addEventListener('click', () => {
  $('#raw-modal').classList.remove('show');
});
$('#btn-raw-confirm').addEventListener('click', async () => {
  const picked = Array.from(document.querySelectorAll('#raw-options input[name="rawfmt"]:checked')).map(r => r.value);
  const fmt = picked.join(',');
  try {
    state.appPaths = await SetAppPath('rawformat', fmt);
    $('#raw-modal').classList.remove('show');
    // 若正在浏览，立即按新格式重新合并显示
    if (state.currentDrive && state.browsePath) {
      clearTileSelection();
      renderBrowser($('#main-content'), state.browseItems);
    }
  } catch (e) {
    showToast('保存失败：' + e, 'error');
  }
});

// ---------- DeepSeek API Key 设置 ----------
document.querySelector('.settings-menu-item[data-setting="deepseek"]').addEventListener('click', (e) => {
  e.stopPropagation();
  state.editingApp = 'deepseek';
  $('#app-modal-title').textContent = 'DeepSeek API Key';
  $('#app-path-label').textContent = 'API Key（sk-...）';
  $('#app-path-input').type = 'password';
  $('#app-path-input').placeholder = '粘贴 DeepSeek API Key';
  $('#app-path-input').value = (state.appPaths.deepSeekKey || '');
  $('#app-modal').classList.add('show');
  $('#settings-menu').classList.remove('show');
});

// ---------- 其他程序连接 ----------
function renderCustomAppList() {
  const box = $('#custom-app-list');
  if (!box) return;
  const apps = Array.isArray(state.appPaths.customApps) ? state.appPaths.customApps : [];
  if (!apps.length) {
    box.innerHTML = '<div class="custom-app-empty">尚未添加其他程序连接</div>';
    return;
  }
  box.innerHTML = apps.map((app, i) => `
    <div class="custom-app-row">
      <span class="custom-app-name">${escapeHtml(app.name)}</span>
      <span class="custom-app-path" title="${escapeAttr(app.path)}">${escapeHtml(app.path)}</span>
      <button class="proj-btn danger custom-app-del" data-idx="${i}">删除</button>
    </div>
  `).join('');
  box.querySelectorAll('.custom-app-del').forEach(btn => {
    btn.addEventListener('click', async () => {
      const app = apps[Number(btn.dataset.idx)];
      if (!app) return;
      try {
        state.appPaths = await RemoveCustomApp(app.name);
        renderCustomAppList();
        renderAppButtons();
        showToast('已删除程序连接：' + app.name, 'success');
      } catch (e) {
        showToast('删除失败：' + e, 'error');
      }
    });
  });
}

document.querySelector('.settings-menu-item[data-setting="customapps"]').addEventListener('click', (e) => {
  e.stopPropagation();
  renderCustomAppList();
  $('#custom-apps-modal').classList.add('show');
  $('#settings-menu').classList.remove('show');
});
$('#btn-custom-apps-close').addEventListener('click', () => {
  $('#custom-apps-modal').classList.remove('show');
});
$('#btn-custom-app-add').addEventListener('click', async () => {
  const name = $('#custom-app-name').value.trim();
  const path = $('#custom-app-path').value.trim();
  try {
    state.appPaths = await SetCustomApp(name, path);
    $('#custom-app-name').value = '';
    $('#custom-app-path').value = '';
    renderCustomAppList();
    renderAppButtons();
    showToast('已保存程序连接：' + name, 'success');
  } catch (e) {
    showToast('添加失败：' + e, 'error');
  }
});

// ---------- 工作区弹窗 ----------
$('#btn-workspace-pick').addEventListener('click', async () => {
  try {
    const dir = await SelectWorkspace();
    if (!dir) return;
    state.appPaths = await SetAppPath('workspace', dir);
    // 新工作区自动补齐拷卡/筛选等子文件夹
    try { await EnsureWorkspaceFolders(); } catch (e) { /* 忽略 */ }
    // 刷新盘符：确保进入拷卡页时 driveOptions 有数据
    try { state.allDrives = await GetAllDrives(); } catch (e) { /* 忽略 */ }
    $('#workspace-modal').classList.remove('show');
    // 切换工作区后自动回到拷卡页面：进度与两个选中集合都重置
    state.currentStage = 0;
    state.progress = [0, 0, 0, 0, 0];
    state.selected.clear();
    state.filterSelected.clear();
    state.currentDrive = '';
    state.browsePath = '';
    state.crumbStack = [];
    state.filterItems = [];
    state.filterUnits = [];
    renderProgress();
    renderMainArea();
    await persistProgress();
  } catch (e) {
    showToast('设置工作区失败：' + e, 'error');
  }
});

// ---------- 弹出储存卡提示 → 进入筛选阶段 ----------
$('#btn-eject-confirm').addEventListener('click', async () => {
  $('#eject-modal').classList.remove('show');
  await enterFilterStage();
});

// ---------- 启动 ----------
async function startup() {
  renderProgress();
  // 先加载盘符：即使稍后因无工作区提前 return，driveOptions 也有可用数据
  try {
    state.allDrives = await GetAllDrives();
  } catch (e) {
    console.error('获取盘符失败', e);
  }
  try {
    state.appPaths = await GetAppPaths();
    renderAppButtons();
    const ws = (state.appPaths.workspace || '').trim();
    // 工作区为空或路径不存在：弹窗重选
    if (!ws || !(await PathExists(ws))) {
      $('#workspace-modal').classList.add('show');
      return;
    }
    // 工作区已设置：自动补齐拷卡/筛选等子文件夹（缺失则创建，不报错）
    try { await EnsureWorkspaceFolders(); } catch (e) { console.error('初始化工作区文件夹失败', e); }
    const p = await LoadProgress();
    // 恢复到上次退出时所在的阶段与进度位置（兼容旧文件字段缺省）
    state.furthestStage = (p.furthestStage != null ? p.furthestStage : p.currentStage) || 0;
    state.currentStage = (p.currentStage != null ? p.currentStage : state.furthestStage) || 0;
    state.progress = Array.isArray(p.stages) ? p.stages : [0, 0, 0, 0, 0];

    // 恢复拷卡 / 筛选页点选状态（路径集合；再次打开时按路径重新勾选）
    state.selected = new Set(Array.isArray(p.copySelected) ? p.copySelected : []);
    state.filterSelected = new Set(Array.isArray(p.filterSelected) ? p.filterSelected : []);
    // 已筛选照片的稳定标识：重命名后仍可匹配，恢复"已筛选"标志
    state.filteredIds = new Set(Array.isArray(p.filteredIds) ? p.filteredIds : []);
    // 恢复阶段内浏览位置
    state.browsePath = p.browsePath || '';
    state.currentDrive = p.currentDrive || '';
    state.filterUnitIdx = p.filterUnitIdx || 0;
    state.filterMemberIdx = p.filterMemberIdx || 0;
    renderProgress();
  } catch (e) {
    console.error('启动加载失败', e);
  }
  if (state.currentStage === 1) {
    // 恢复到筛选阶段：拷卡文件夹缺失也已由 EnsureWorkspaceFolders 自动创建
    const copyDir = (state.appPaths.workspace || '').trim() + '\\拷卡';
    state.filterLoadedPath = copyDir;
    state.previewOpen = true;
    await loadFilterFolder();
    // 恢复上次的浏览焦点位置（loadFilterFolder 会重置为 0，需在其后覆盖）
    if (state.filterUnits.length) {
      state.filterUnitIdx = Math.max(0, Math.min(state.filterUnits.length - 1, state.filterUnitIdx));
      const fu = state.filterUnits[state.filterUnitIdx];
      state.filterMemberIdx = Math.max(0, Math.min(fu.members.length - 1, state.filterMemberIdx));
      state.previewPath = focusPath();
    }
    renderMainArea();
    refreshSelection();
  } else if (state.currentStage === 2) {
    // 恢复到重命名阶段：加载工作区筛选文件夹
    state.renameLoadedPath = (state.appPaths.workspace || '').trim() + '\\筛选';
    await loadRenameFolder();
  } else if (state.currentStage === 0 && state.browsePath) {
    // 恢复到拷卡页上次的浏览目录（若仍存在），随后同步点选框
    try {
      if (await PathExists(state.browsePath)) {
        await loadDirectory(state.browsePath);
        refreshSelection();
      } else {
        state.browsePath = '';
        state.currentDrive = '';
        renderMainArea();
      }
    } catch (e) {
      state.browsePath = '';
      state.currentDrive = '';
      renderMainArea();
    }
  } else {
    renderMainArea();
  }
  detectUsb();
  usbTimer = setInterval(detectUsb, 2000);
  // 定期刷新盘符列表（手动选盘场景）
  setInterval(async () => {
    try {
      const ds = await GetAllDrives();
      const changed = ds.length !== state.allDrives.length || ds.some((d, i) => d !== state.allDrives[i]);
      state.allDrives = ds;
      if (changed && !state.currentDrive) renderMainArea();
    } catch (e) { /* 忽略 */ }
  }, 5000);
}

startup();
