package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// CustomApp 用户在设置里自行添加的程序连接
type CustomApp struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

// AppPaths 保存 PS、LR 的可执行文件地址、工作区地址、RAW 格式与自定义程序
type AppPaths struct {
	PS          string      `json:"ps"`
	LR          string      `json:"lr"`
	Workspace   string      `json:"workspace"`
	RawFormat   string      `json:"rawFormat"`
	DeepSeekKey string      `json:"deepSeekKey"`
	CustomApps  []CustomApp `json:"customApps"`
}

// legacyAppPathsFile 旧版本配置位置（用户配置目录），仅用于首次升级时一次性迁移
func legacyAppPathsFile() string {
	base, err := os.UserConfigDir()
	if err != nil {
		base, _ = os.UserHomeDir()
	}
	return filepath.Join(base, "PhotographyAssistant", "apps.json")
}

// appPathsFile 当前配置位置：与应用程序 exe 同目录的 apps.json。
// 这样配置随程序一起（复制/移动程序目录即带上配置），且不依赖用户目录。
func appPathsFile() string {
	exe, err := os.Executable()
	if err == nil && exe != "" {
		return filepath.Join(filepath.Dir(exe), "apps.json")
	}
	// 极端情况取不到 exe 路径时退回旧位置
	return legacyAppPathsFile()
}

// migrateLegacyConfig 首次运行时把旧位置配置迁移到 exe 同目录（仅一次）。
// 迁移后所有读写都只认 exe 同目录的 apps.json。
func migrateLegacyConfig() {
	newFile := appPathsFile()
	oldFile := legacyAppPathsFile()
	if newFile == oldFile {
		return
	}
	if _, err := os.Stat(newFile); err == nil {
		return // 新位置已有配置，不覆盖
	}
	data, err := os.ReadFile(oldFile)
	if err != nil {
		return // 旧位置无配置或不可读，无需迁移
	}
	var paths AppPaths
	if json.Unmarshal(data, &paths) != nil {
		return
	}
	_ = writeAppPaths(paths) // 尽力迁移，失败也不阻塞启动
}

func readAppPaths() (AppPaths, error) {
	migrateLegacyConfig()
	data, err := os.ReadFile(appPathsFile())
	if err != nil {
		if os.IsNotExist(err) {
			return AppPaths{}, nil
		}
		return AppPaths{}, err
	}
	var paths AppPaths
	if err := json.Unmarshal(data, &paths); err != nil {
		return AppPaths{}, err
	}
	if paths.CustomApps == nil {
		paths.CustomApps = []CustomApp{}
	}
	return paths, nil
}

func writeAppPaths(paths AppPaths) error {
	f := appPathsFile()
	if err := os.MkdirAll(filepath.Dir(f), 0755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(paths, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(f, data, 0644)
}

// GetAppPaths 返回已配置的 PS / LR 地址
func (a *App) GetAppPaths() (AppPaths, error) {
	return readAppPaths()
}

// SetAppPath 设置 PS、LR 或工作区的地址。which: "ps" / "lr" / "workspace"
func (a *App) SetAppPath(which string, path string) (AppPaths, error) {
	path = strings.TrimSpace(path)
	paths, err := readAppPaths()
	if err != nil {
		return paths, err
	}
	switch strings.ToLower(which) {
	case "ps":
		paths.PS = path
	case "lr":
		paths.LR = path
	case "workspace":
		paths.Workspace = path
	case "rawformat":
		paths.RawFormat = path
	case "deepseek":
		paths.DeepSeekKey = path
	default:
		return paths, fmt.Errorf("未知的程序标识: %s", which)
	}
	if err := writeAppPaths(paths); err != nil {
		return paths, err
	}
	return paths, nil
}

// SetCustomApp 新增或更新一个自定义程序连接（按名称去重，名称大小写不敏感）
func (a *App) SetCustomApp(name string, path string) (AppPaths, error) {
	name = strings.TrimSpace(name)
	path = strings.TrimSpace(path)
	paths, err := readAppPaths()
	if err != nil {
		return paths, err
	}
	if name == "" {
		return paths, fmt.Errorf("请输入程序名称")
	}
	if path == "" {
		return paths, fmt.Errorf("请输入程序地址")
	}
	info, err := os.Stat(path)
	if err != nil || info.IsDir() {
		return paths, fmt.Errorf("地址无效，请填写可执行文件的完整路径")
	}
	found := false
	for i := range paths.CustomApps {
		if strings.EqualFold(strings.TrimSpace(paths.CustomApps[i].Name), name) {
			paths.CustomApps[i] = CustomApp{Name: paths.CustomApps[i].Name, Path: path}
			found = true
			break
		}
	}
	if !found {
		paths.CustomApps = append(paths.CustomApps, CustomApp{Name: name, Path: path})
	}
	if err := writeAppPaths(paths); err != nil {
		return paths, err
	}
	return paths, nil
}

// RemoveCustomApp 按名称删除一个自定义程序连接
func (a *App) RemoveCustomApp(name string) (AppPaths, error) {
	name = strings.TrimSpace(name)
	paths, err := readAppPaths()
	if err != nil {
		return paths, err
	}
	kept := make([]CustomApp, 0, len(paths.CustomApps))
	for _, c := range paths.CustomApps {
		if strings.EqualFold(strings.TrimSpace(c.Name), name) {
			continue
		}
		kept = append(kept, c)
	}
	paths.CustomApps = kept
	if err := writeAppPaths(paths); err != nil {
		return paths, err
	}
	return paths, nil
}

// OpenApp 启动 PS、LR 或自定义程序。which: "ps" / "lr" / "custom:名称"
func (a *App) OpenApp(which string) error {
	paths, err := readAppPaths()
	if err != nil {
		return err
	}
	var target string
	switch strings.ToLower(which) {
	case "ps":
		target = paths.PS
	case "lr":
		target = paths.LR
	default:
		if strings.HasPrefix(strings.ToLower(which), "custom:") {
			name := strings.TrimSpace(which[len("custom:"):])
			for _, c := range paths.CustomApps {
				if strings.EqualFold(strings.TrimSpace(c.Name), name) {
					target = c.Path
					break
				}
			}
			if target == "" {
				return fmt.Errorf("未找到自定义程序: %s", name)
			}
		} else {
			return fmt.Errorf("未知的程序标识: %s", which)
		}
	}
	if target == "" {
		return fmt.Errorf("尚未配置该程序的地址")
	}
	if _, err := os.Stat(target); err != nil {
		return fmt.Errorf("地址无效: %w", err)
	}
	cmd := exec.Command(target)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动失败: %w", err)
	}
	return nil
}
