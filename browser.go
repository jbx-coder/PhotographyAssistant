package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// BrowseItem 文件/文件夹条目（模仿 LR 导入视图）
type BrowseItem struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	IsDir     bool   `json:"isDir"`
	Size      int64  `json:"size"`
	ModTime   int64  `json:"modTime"` // Unix 秒，供前端按修改日期排序/分组
	Ext       string `json:"ext"`
	Thumbnail string `json:"thumbnail"`
}

// ListDirectoryContents 列出目录中的文件夹与文件（缩略图仅图片生成）
func (a *App) ListDirectoryContents(dir string) ([]BrowseItem, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("无法读取目录: %w", err)
	}
	result := make([]BrowseItem, 0)
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		full := filepath.Join(dir, name)
		info, err := e.Info()
		if err != nil {
			continue
		}
		item := BrowseItem{
			Name:    name,
			Path:    full,
			IsDir:   e.IsDir(),
			Size:    info.Size(),
			ModTime: info.ModTime().Unix(),
		}
		if !e.IsDir() {
			item.Ext = strings.ToLower(filepath.Ext(name))
		}
		result = append(result, item)
	}
	// 文件夹在前，其后按名称排序
	sort.SliceStable(result, func(i, j int) bool {
		if result[i].IsDir != result[j].IsDir {
			return result[i].IsDir
		}
		return strings.ToLower(result[i].Name) < strings.ToLower(result[j].Name)
	})
	return result, nil
}

// 拷卡文件夹名：导入的卡内文件统一复制到工作区下此文件夹
const copyCardFolder = "拷卡"

// 筛选文件夹名：筛选阶段选中的照片复制到工作区下此文件夹
const filterFolder = "筛选"

// ImportSelected 在工作区下的"拷卡"文件夹中复制所有选中文件，返回目标文件夹路径
func (a *App) ImportSelected(sources []string) (string, error) {
	return a.copyToWorkspaceFolder(sources, copyCardFolder)
}

// FilterSelected 在工作区下的"筛选"文件夹中复制所有选中文件，返回目标文件夹路径
func (a *App) FilterSelected(sources []string) (string, error) {
	return a.copyToWorkspaceFolder(sources, filterFolder)
}

// copyToWorkspaceFolder 把选中文件复制到工作区下指定子文件夹，并通过 copy-progress 事件上报进度
func (a *App) copyToWorkspaceFolder(sources []string, folderName string) (string, error) {
	paths, err := readAppPaths()
	if err != nil {
		return "", err
	}
	workspace := strings.TrimSpace(paths.Workspace)
	if workspace == "" {
		return "", fmt.Errorf("尚未设置工作区")
	}
	folder := filepath.Join(workspace, folderName)
	if err := os.MkdirAll(folder, 0755); err != nil {
		return "", fmt.Errorf("无法创建文件夹 %s: %w", folderName, err)
	}
	total := len(sources)
	emitProgress := func(current int, done bool) {
		if a.ctx == nil {
			return
		}
		percent := 0
		if total > 0 {
			percent = current * 100 / total
		}
		runtime.EventsEmit(a.ctx, "copy-progress", map[string]interface{}{
			"current": current,
			"total":   total,
			"percent": percent,
			"done":    done,
		})
	}

	emitProgress(0, false)
	copied := 0
	for i, src := range sources {
		dest := uniquePath(filepath.Join(folder, filepath.Base(src)))
		if err := copyFile(src, dest); err == nil {
			copied++
		}
		// 无论成功与否都推进进度，避免进度条卡住
		emitProgress(i+1, false)
	}
	emitProgress(total, true)
	if copied == 0 && total > 0 {
		return folder, fmt.Errorf("没有文件复制成功")
	}
	return folder, nil
}

// GetImportedNames 返回工作区"拷卡"文件夹中已存在的文件名集合（用于标记已导入）。
// 同时兼容旧版"导入"文件夹，避免历史拷入的照片丢失绿勾标记。
func (a *App) GetImportedNames() (map[string]bool, error) {
	result := make(map[string]bool)
	paths, err := readAppPaths()
	if err != nil {
		return result, err
	}
	workspace := strings.TrimSpace(paths.Workspace)
	if workspace == "" {
		return result, nil
	}
	// 新位置"拷卡" + 旧位置"导入"都读取并集
	for _, name := range []string{copyCardFolder, "导入"} {
		folder := filepath.Join(workspace, name)
		entries, err := os.ReadDir(folder)
		if err != nil {
			continue // 文件夹不存在或不可读则跳过
		}
		for _, e := range entries {
			if !e.IsDir() {
				result[e.Name()] = true
			}
		}
	}
	return result, nil
}

// PathExists 检查路径是否存在（用于启动时校验工作区）
func (a *App) PathExists(path string) bool {
	if strings.TrimSpace(path) == "" {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// OpenFile 使用系统默认程序打开文件
func (a *App) OpenFile(path string) error {
	if _, err := os.Stat(path); err != nil {
		return fmt.Errorf("路径无效: %w", err)
	}
	cmd := exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", path)
	return cmd.Start()
}
