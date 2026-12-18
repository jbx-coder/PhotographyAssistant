package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// FinalizeExport 完成「导出发布」收尾，全部基于当前工作区路径：
//  1. 删除 工作区\拷卡 文件夹及其内所有文件；
//  2. 将 工作区\筛选 文件夹内的所有文件移动到工作区根目录（同名冲突自动改名），随后删除筛选文件夹；
//  3. 工作区\导出 文件夹保持不变；
//  4. 删除工作区下的进度 json（摄影助手进度.json）；
//  5. 最后清空 apps.json 中的 workspace（使程序回到「未设置工作区」状态）。
//
// 注意：所有依赖工作区路径的操作必须在清空 apps.json 之前完成，
// 因为 currentWorkspace()/progressFile() 都从 apps.json 读取工作区路径。
func (a *App) FinalizeExport() (OperationResult, error) {
	result := OperationResult{Errors: []string{}}
	paths, err := readAppPaths()
	if err != nil {
		return result, err
	}
	ws := strings.TrimSpace(paths.Workspace)
	if ws == "" {
		return result, fmt.Errorf("尚未设置工作区")
	}

	// 1) 删除拷卡文件夹及其中所有文件
	copyDir := filepath.Join(ws, "拷卡")
	if _, err := os.Stat(copyDir); err == nil {
		if err := os.RemoveAll(copyDir); err != nil {
			result.Errors = append(result.Errors, fmt.Sprintf("删除拷卡文件夹失败: %v", err))
		}
	}

	// 2) 将筛选文件夹内的所有文件移动到工作区根目录
	filterDir := filepath.Join(ws, "筛选")
	if entries, err := os.ReadDir(filterDir); err == nil {
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			src := filepath.Join(filterDir, e.Name())
			dest := filepath.Join(ws, e.Name())
			dest = resolveConflict(src, dest, ConflictRename)
			if dest == "" {
				continue
			}
			if err := moveFile(src, dest); err != nil {
				result.Failed++
				result.Errors = append(result.Errors, fmt.Sprintf("%s: %v", e.Name(), err))
			} else {
				result.Success++
			}
		}
	}

	// 3) 筛选文件已全部移出，删除空的筛选文件夹（连同可能残留的子目录）
	if _, err := os.Stat(filterDir); err == nil {
		if err := os.RemoveAll(filterDir); err != nil {
			result.Errors = append(result.Errors, fmt.Sprintf("删除筛选文件夹失败: %v", err))
		}
	}

	// 4) 导出文件夹保持不变（不处理）

	// 5) 删除工作区进度 json
	_ = os.Remove(filepath.Join(ws, workspaceProgressName))

	// 6) 最后清空 apps.json 的 workspace，使程序回到未设置工作区状态
	paths.Workspace = ""
	if err := writeAppPaths(paths); err != nil {
		return result, err
	}

	return result, nil
}
