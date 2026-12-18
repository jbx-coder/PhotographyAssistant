package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// RenamePair 单个重命名请求：Path 为文件完整路径，NewName 为新文件名（不含路径，可含或不含扩展名）。
type RenamePair struct {
	Path    string `json:"path"`
	NewName string `json:"newName"`
}

// RenameResult 批量重命名结果
type RenameResult struct {
	Success int      `json:"success"`
	Failed  int      `json:"failed"`
	Errors  []string `json:"errors"`
	// Applied 记录实际发生的 旧路径->新路径，用于撤销
	Applied []renameApplied `json:"applied"`
}

type renameApplied struct {
	OldPath string `json:"oldPath"`
	NewPath string `json:"newPath"`
}

// ensureExt 若 newName 没有扩展名，则沿用原文件扩展名
func ensureExt(newName, oldPath string) string {
	newName = strings.TrimSpace(newName)
	if newName == "" {
		return ""
	}
	if filepath.Ext(newName) == "" {
		newName += filepath.Ext(oldPath)
	}
	return newName
}

// RenameFiles 批量重命名：每个 pair 的 NewName 不含路径；若与目标同目录同名冲突，自动加序号避免覆盖。
func (a *App) RenameFiles(pairs []RenamePair) (RenameResult, error) {
	result := RenameResult{Errors: []string{}, Applied: []renameApplied{}}
	// 先规划：计算所有目标路径，避免批量内互相占用文件名
	type plan struct{ old, dest string }
	plans := make([]plan, 0, len(pairs))
	occupied := map[string]bool{}
	// 先占用所有「保持不变」的文件名，避免被其它文件占用后覆盖
	allOld := map[string]bool{}
	for _, p := range pairs {
		allOld[strings.ToLower(p.Path)] = true
	}
	for _, p := range pairs {
		old := p.Path
		name := ensureExt(p.NewName, old)
		if name == "" {
			result.Failed++
			result.Errors = append(result.Errors, fmt.Sprintf("%s: 新文件名为空", filepath.Base(old)))
			continue
		}
		dir := filepath.Dir(old)
		dest := filepath.Join(dir, name)
		// 若 dest 就是自己，跳过（但保持 occupied）
		if strings.EqualFold(dest, old) {
			continue
		}
		base := name
		ext := filepath.Ext(base)
		stem := strings.TrimSuffix(base, ext)
		n := 1
		lowerDest := strings.ToLower(dest)
		for occupied[lowerDest] || (fileExists(dest) && !allOld[strings.ToLower(dest)]) {
			dest = filepath.Join(dir, fmt.Sprintf("%s_%d%s", stem, n, ext))
			lowerDest = strings.ToLower(dest)
			n++
		}
		occupied[lowerDest] = true
		plans = append(plans, plan{old: old, dest: dest})
	}

	applied := []renameApplied{}
	for _, pl := range plans {
		if err := os.Rename(pl.old, pl.dest); err != nil {
			result.Failed++
			result.Errors = append(result.Errors, fmt.Sprintf("%s: %v", filepath.Base(pl.old), err))
			continue
		}
		result.Success++
		applied = append(applied, renameApplied{OldPath: pl.old, NewPath: pl.dest})
	}
	result.Applied = applied
	if len(applied) > 0 {
		srcs := make([]string, 0, len(applied))
		dsts := make([]string, 0, len(applied))
		for _, ap := range applied {
			srcs = append(srcs, ap.OldPath)
			dsts = append(dsts, ap.NewPath)
		}
		a.pushOp(OpLog{Type: "rename", Sources: srcs, Targets: dsts})
	}
	return result, nil
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// photoTime 读取文件 EXIF 拍摄时间；读不到返回 false。复用 readPhotoInfo + parseExifTime。
func photoTime(p string) (time.Time, bool) {
	info := readPhotoInfo(p)
	if info.DateTime == "" {
		return time.Time{}, false
	}
	return parseExifTime(info.DateTime)
}

// RenameOne 重命名单个文件，返回新完整路径。供 AI 单张重命名使用。
func (a *App) RenameOne(path, newName string) (string, error) {
	res, err := a.RenameFiles([]RenamePair{{Path: path, NewName: newName}})
	if err != nil {
		return "", err
	}
	if res.Failed > 0 || len(res.Applied) == 0 {
		return "", fmt.Errorf("重命名失败: %s", strings.Join(res.Errors, "; "))
	}
	return res.Applied[0].NewPath, nil
}

// autoRenameItem 自动重命名排序用的中间结构
type autoRenameItem struct {
	stem  string // 去除扩展名后的名字（RAW/JPG 同名合并用）
	paths []string
	time  time.Time
	idx   int // 稳定排序用
}

// AutoRename 把目录内所有文件按拍摄时间从早到晚排序，用连续自然数重命名。
// 编号位数自动按「合并后的文件单元数」决定：11 个单元→2 位，103 个→3 位（即单元数十进制位数）。
// 同名（同 stem）的 RAW 与 JPG 视为一个单元、分配相同编号；扩展名保持不变。返回重命名结果。
func (a *App) AutoRename(dir string, digits int) (RenameResult, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return RenameResult{Errors: []string{}}, fmt.Errorf("无法读取目录: %w", err)
	}
	// 收集文件（排除目录与已生成的编号文件由调用方决定）
	files := []string{}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		files = append(files, filepath.Join(dir, e.Name()))
	}

	// 读取拍摄时间：复用 PhotoInfo 的 EXIF 解析（通过 getPhotoInfoOne）
	times := map[string]time.Time{}
	for _, p := range files {
		if t, ok := photoTime(p); ok {
			times[p] = t
		} else if info, err := os.Stat(p); err == nil {
			times[p] = info.ModTime()
		} else {
			times[p] = time.Time{}
		}
	}

	// 按 stem 分组（同名 RAW/JPG 合并）
	byStem := map[string]*autoRenameItem{}
	idx := 0
	for _, p := range files {
		stem := strings.TrimSuffix(filepath.Base(p), filepath.Ext(p))
		item := byStem[stem]
		if item == nil {
			item = &autoRenameItem{stem: stem, idx: idx}
			byStem[stem] = item
		}
		item.paths = append(item.paths, p)
		t := times[p]
		if item.time.IsZero() || (t.Before(item.time)) {
			item.time = t
		}
		idx++
	}

	items := make([]*autoRenameItem, 0, len(byStem))
	for _, it := range byStem {
		items = append(items, it)
	}
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].time.Equal(items[j].time) {
			return items[i].idx < items[j].idx
		}
		return items[i].time.Before(items[j].time)
	})

	// 位数自动 = 文件单元数的十进制位数（RAW/JPG 合并已体现在 items 里）
	digits = len(strconv.Itoa(len(items)))
	if digits < 1 {
		digits = 1
	}
	pairs := make([]RenamePair, 0, len(files))
	format := fmt.Sprintf("%%0%dd", digits)
	for i, it := range items {
		num := fmt.Sprintf(format, i+1)
		for _, p := range it.paths {
			pairs = append(pairs, RenamePair{Path: p, NewName: num + filepath.Ext(p)})
		}
	}
	return a.RenameFiles(pairs)
}
