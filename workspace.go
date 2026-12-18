package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// ---------- 进度状态持久化（按工作区独立存放） ----------

type ProgressState struct {
	CurrentStage  int   `json:"currentStage"`
	FurthestStage int   `json:"furthestStage"` // 历史达到的最远阶段，用于启动恢复与顶部进度条
	Stages        []int `json:"stages"`

	// 拷卡页 / 筛选页的点选状态：再次打开程序时恢复点选框
	// 存文件路径（相对工作区的相对路径优先，退化为绝对路径），恢复时按 basename/路径匹配
	CopySelected   []string `json:"copySelected"`
	FilterSelected []string `json:"filterSelected"`

	// 进度位置：拷卡页浏览路径、当前盘符、筛选页焦点单元/成员
	BrowsePath      string `json:"browsePath"`
	CurrentDrive    string `json:"currentDrive"`
	FilterUnitIdx   int    `json:"filterUnitIdx"`
	FilterMemberIdx int    `json:"filterMemberIdx"`

	// 已筛选照片集合：元素为稳定标识「大小_修改时间」，不含文件名。
	// 重命名只改文件名、不改大小与修改时间，因此重命名后仍能匹配到已筛选标志。
	FilteredIds []string `json:"filteredIds"`
}

// workspaceProgressName 每个工作区下的进度文件名
const workspaceProgressName = "摄影助手进度.json"

// currentWorkspace 从 apps.json 读取当前工作区路径
func currentWorkspace() string {
	paths, err := readAppPaths()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(paths.Workspace)
}

// progressFile 进度文件位于当前工作区目录下：一个工作区一份进度
func progressFile() string {
	return filepath.Join(currentWorkspace(), workspaceProgressName)
}

func defaultProgress() ProgressState {
	return ProgressState{
		CurrentStage:  0,
		FurthestStage: 0,
		Stages:        []int{0, 0, 0, 0, 0},
		CopySelected:  []string{},
		FilterSelected: []string{},
		FilteredIds:    []string{},
	}
}

// LoadProgress 读取当前工作区已保存的进度；不存在则返回默认值
func (a *App) LoadProgress() (ProgressState, error) {
	data, err := os.ReadFile(progressFile())
	if err != nil {
		if os.IsNotExist(err) {
			return defaultProgress(), nil
		}
		return defaultProgress(), err
	}
	var state ProgressState
	if err := json.Unmarshal(data, &state); err != nil {
		return defaultProgress(), nil
	}
	if len(state.Stages) != 5 {
		state.Stages = []int{0, 0, 0, 0, 0}
	}
	if state.CurrentStage < 0 || state.CurrentStage > 4 {
		state.CurrentStage = 0
	}
	if state.FurthestStage < 0 || state.FurthestStage > 4 {
		state.FurthestStage = 0
	}
	// 兼容旧进度文件：没有 furthestStage 时以已保存的 currentStage 兜底
	if state.FurthestStage < state.CurrentStage {
		state.FurthestStage = state.CurrentStage
	}
	// 新增字段归一化：旧文件缺字段时为 nil，前端按空集合处理
	if state.CopySelected == nil {
		state.CopySelected = []string{}
	}
	if state.FilterSelected == nil {
		state.FilterSelected = []string{}
	}
	if state.FilteredIds == nil {
		state.FilteredIds = []string{}
	}
	return state, nil
}

// SaveProgress 保存当前进度到工作区目录
func (a *App) SaveProgress(state ProgressState) error {
	if len(state.Stages) != 5 {
		state.Stages = []int{0, 0, 0, 0, 0}
	}
	ws := currentWorkspace()
	if ws == "" {
		return fmt.Errorf("尚未设置工作区，无法保存进度")
	}
	if err := os.MkdirAll(ws, 0755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(ws, workspaceProgressName), data, 0644)
}

// EnsureWorkspaceFolders 确保工作区下的功能子文件夹存在（幂等），返回创建后的工作区路径。
// 若工作区缺失「拷卡」「筛选」等子文件夹，自动创建，不再报错。
func (a *App) EnsureWorkspaceFolders() (string, error) {
	ws := currentWorkspace()
	if ws == "" {
		return "", fmt.Errorf("尚未设置工作区")
	}
	for _, name := range []string{"拷卡", "筛选", "导出"} {
		if err := os.MkdirAll(filepath.Join(ws, name), 0755); err != nil {
			return "", fmt.Errorf("无法创建文件夹 %s: %w", name, err)
		}
	}
	return ws, nil
}

// ---------- 工作区选择 ----------

// SelectWorkspace 打开系统目录选择对话框，用于选择工作区文件夹
func (a *App) SelectWorkspace() (string, error) {
	return runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "选择工作区文件夹",
	})
}

// ---------- USB 可移动磁盘检测 ----------

const driveRemovable = 2

var (
	modKernel32       = syscall.NewLazyDLL("kernel32.dll")
	procGetDriveTypeW = modKernel32.NewProc("GetDriveTypeW")
)

func getDriveType(root string) uint {
	p, err := syscall.UTF16PtrFromString(root)
	if err != nil {
		return 0
	}
	ret, _, _ := procGetDriveTypeW.Call(uintptr(unsafe.Pointer(p)))
	return uint(ret)
}

// GetRemovableDrives 返回当前插入的可移动磁盘（U 盘/储存卡）盘符列表
func (a *App) GetRemovableDrives() []string {
	drives := make([]string, 0)
	for _, letter := range "ABCDEFGHIJKLMNOPQRSTUVWXYZ" {
		root := string(letter) + ":\\"
		if _, err := os.Stat(root); err != nil {
			continue
		}
		if getDriveType(root) == driveRemovable {
			drives = append(drives, string(letter)+":")
		}
	}
	return drives
}

// GetAllDrives 返回当前系统上所有可访问的盘符（含固定盘），供手动选盘使用
func (a *App) GetAllDrives() []string {
	drives := make([]string, 0)
	for _, letter := range "ABCDEFGHIJKLMNOPQRSTUVWXYZ" {
		root := string(letter) + ":\\"
		if _, err := os.Stat(root); err != nil {
			continue
		}
		drives = append(drives, string(letter)+":")
	}
	return drives
}
