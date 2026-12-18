package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// App struct
type App struct {
	ctx        context.Context
	thumbMu    sync.RWMutex
	thumbCache map[string]string // path -> base64 data URL
	opStack    []OpLog           // undo stack
	recycleDir string
}

// NewApp creates a new App application struct
func NewApp() *App {
	home, _ := os.UserHomeDir()
	return &App{
		thumbCache: make(map[string]string),
		opStack:    make([]OpLog, 0),
		recycleDir: filepath.Join(home, "PhotographyAssistant", "RecycleBin"),
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	runtime.WindowSetTitle(ctx, "PhotographyAssistant — 摄影师照片导航器")
	os.MkdirAll(a.recycleDir, 0755)
}

// ---------- Data types ----------

type FileInfo struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	Size      int64  `json:"size"`
	ModTime   string `json:"modTime"`
	Ext       string `json:"ext"`
	Thumbnail string `json:"thumbnail"`
}

type DirEntry struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	HasChild bool   `json:"hasChild"`
}

type OperationResult struct {
	Success int      `json:"success"`
	Failed  int      `json:"failed"`
	Errors  []string `json:"errors"`
}

type OpLog struct {
	ID        string   `json:"id"`
	Type      string   `json:"type"` // copy | move | delete
	Sources   []string `json:"sources"`
	Targets   []string `json:"targets"`
	Timestamp string   `json:"timestamp"`
}

type ConflictPolicy string

const (
	ConflictSkip      ConflictPolicy = "skip"
	ConflictOverwrite ConflictPolicy = "overwrite"
	ConflictRename    ConflictPolicy = "rename"
)

var imageExts = map[string]bool{
	".jpg": true, ".jpeg": true, ".png": true, ".gif": true,
	".bmp": true, ".webp": true, ".tif": true, ".tiff": true,
}

// ---------- Dialogs ----------

// SelectDirectory opens a native directory picker
func (a *App) SelectDirectory() (string, error) {
	return runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "选择照片文件夹",
	})
}

// ---------- Browsing ----------

// ListDrives returns Windows drive letters available
func (a *App) ListDrives() []string {
	drives := make([]string, 0)
	for _, letter := range "ABCDEFGHIJKLMNOPQRSTUVWXYZ" {
		p := fmt.Sprintf("%c:\\", letter)
		if _, err := os.Stat(p); err == nil {
			drives = append(drives, p)
		}
	}
	return drives
}

// ListSubDirectories lists child folders of a directory
func (a *App) ListSubDirectories(dir string) ([]DirEntry, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("无法读取目录: %w", err)
	}
	result := make([]DirEntry, 0)
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		full := filepath.Join(dir, e.Name())
		child, _ := os.ReadDir(full)
		hasChild := false
		for _, c := range child {
			if c.IsDir() {
				hasChild = true
				break
			}
		}
		result = append(result, DirEntry{Name: e.Name(), Path: full, HasChild: hasChild})
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Name < result[j].Name })
	return result, nil
}

// ListPhotos lists photos in a directory (non-recursive), with thumbnails
func (a *App) ListPhotos(dir string) ([]FileInfo, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("无法读取目录: %w", err)
	}
	result := make([]FileInfo, 0)
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		ext := strings.ToLower(filepath.Ext(e.Name()))
		if !imageExts[ext] {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		full := filepath.Join(dir, e.Name())
		result = append(result, FileInfo{
			Name:    e.Name(),
			Path:    full,
			Size:    info.Size(),
			ModTime: info.ModTime().Format("2006-01-02 15:04"),
			Ext:     ext,
		})
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Name < result[j].Name })
	return result, nil
}

// GetThumbnail returns a base64 data URL thumbnail for a photo (cached in memory)
func (a *App) GetThumbnail(path string, maxSize int) (string, error) {
	if maxSize <= 0 {
		maxSize = 240
	}

	// 缓存 key 带尺寸，避免不同请求尺寸互相串用
	cacheKey := fmt.Sprintf("%s|%d", path, maxSize)
	a.thumbMu.RLock()
	cached, ok := a.thumbCache[cacheKey]
	a.thumbMu.RUnlock()
	if ok {
		return cached, nil
	}

	// RAW / 视频：走 Windows Shell 系统预览（JPG/PNG 等仍走下方原生解码）
	if needsShellThumb(path) {
		url, err := shellThumbnailDataURL(path, maxSize)
		if err == nil && url != "" {
			a.thumbMu.Lock()
			a.thumbCache[cacheKey] = url
			a.thumbMu.Unlock()
			return url, nil
		}
		// Shell 失败时返回空，前端显示文件类型占位，不报错弹窗
		return "", err
	}

	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("无法读取图片: %w", err)
	}

	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		// Non-decodable formats (HEIC etc.): return empty, frontend shows placeholder
		return "", nil
	}

	bounds := img.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	if w > maxSize || h > maxSize {
		var nw, nh int
		if w > h {
			nw, nh = maxSize, h*maxSize/w
		} else {
			nw, nh = w*maxSize/h, maxSize
		}
		img = resizeImage(img, nw, nh)
	}

	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 75}); err != nil {
		return "", err
	}
	dataURL := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())

	a.thumbMu.Lock()
	a.thumbCache[cacheKey] = dataURL
	a.thumbMu.Unlock()
	return dataURL, nil
}

// GetImageDataURL 把本地图片转为 base64 data URL（供 AI 图像识别）。
// 最长边限制为 maxSize（默认 1280），JPEG 质量 80，控制请求体大小。
func (a *App) GetImageDataURL(path string, maxSize int) (string, error) {
	if maxSize <= 0 {
		maxSize = 1280
	}
	// RAW / 视频：交给 Windows Shell 取预览图，供 AI 看图识别
	if needsShellThumb(path) {
		return shellThumbnailDataURL(path, maxSize)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("无法读取图片: %w", err)
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return "", fmt.Errorf("无法解码图片（可能是不支持的格式如 HEIC）: %w", err)
	}
	bounds := img.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	if w > maxSize || h > maxSize {
		var nw, nh int
		if w > h {
			nw, nh = maxSize, h*maxSize/w
		} else {
			nw, nh = w*maxSize/h, maxSize
		}
		img = resizeImage(img, nw, nh)
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80}); err != nil {
		return "", err
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

// resizeImage performs simple nearest-neighbor resize (stdlib only)
func resizeImage(src image.Image, nw, nh int) image.Image {
	if nw < 1 {
		nw = 1
	}
	if nh < 1 {
		nh = 1
	}
	dst := image.NewRGBA(image.Rect(0, 0, nw, nh))
	b := src.Bounds()
	for y := 0; y < nh; y++ {
		for x := 0; x < nw; x++ {
			sx := b.Min.X + x*b.Dx()/nw
			sy := b.Min.Y + y*b.Dy()/nh
			dst.Set(x, y, src.At(sx, sy))
		}
	}
	return dst
}

// ---------- File operations ----------

func (a *App) CopyFiles(sources []string, targetDir string, policy string) (OperationResult, error) {
	result := OperationResult{Errors: []string{}}
	if err := os.MkdirAll(targetDir, 0755); err != nil {
		return result, fmt.Errorf("无法创建目标目录: %w", err)
	}
	targets := make([]string, 0)
	for _, src := range sources {
		dest := filepath.Join(targetDir, filepath.Base(src))
		dest = resolveConflict(src, dest, ConflictPolicy(policy))
		if dest == "" {
			continue
		}
		if err := copyFile(src, dest); err != nil {
			result.Failed++
			result.Errors = append(result.Errors, fmt.Sprintf("%s: %v", filepath.Base(src), err))
		} else {
			result.Success++
			targets = append(targets, dest)
		}
	}
	a.pushOp(OpLog{Type: "copy", Sources: sources, Targets: targets})
	return result, nil
}

func (a *App) MoveFiles(sources []string, targetDir string, policy string) (OperationResult, error) {
	result := OperationResult{Errors: []string{}}
	if err := os.MkdirAll(targetDir, 0755); err != nil {
		return result, fmt.Errorf("无法创建目标目录: %w", err)
	}
	targets := make([]string, 0)
	for _, src := range sources {
		dest := filepath.Join(targetDir, filepath.Base(src))
		dest = resolveConflict(src, dest, ConflictPolicy(policy))
		if dest == "" {
			continue
		}
		if err := moveFile(src, dest); err != nil {
			result.Failed++
			result.Errors = append(result.Errors, fmt.Sprintf("%s: %v", filepath.Base(src), err))
		} else {
			result.Success++
			targets = append(targets, dest)
		}
	}
	a.pushOp(OpLog{Type: "move", Sources: sources, Targets: targets})
	return result, nil
}

// DeleteFiles moves files to in-app recycle bin (never permanent deletion)
func (a *App) DeleteFiles(sources []string) (OperationResult, error) {
	result := OperationResult{Errors: []string{}}
	if err := os.MkdirAll(a.recycleDir, 0755); err != nil {
		return result, fmt.Errorf("无法创建回收站: %w", err)
	}
	targets := make([]string, 0)
	for _, src := range sources {
		dest := uniquePath(filepath.Join(a.recycleDir, filepath.Base(src)))
		if err := moveFile(src, dest); err != nil {
			result.Failed++
			result.Errors = append(result.Errors, fmt.Sprintf("%s: %v", filepath.Base(src), err))
		} else {
			result.Success++
			targets = append(targets, dest)
		}
	}
	a.pushOp(OpLog{Type: "delete", Sources: sources, Targets: targets})
	return result, nil
}

// UndoLast reverts the most recent operation
func (a *App) UndoLast() (OperationResult, error) {
	result := OperationResult{Errors: []string{}}
	if len(a.opStack) == 0 {
		return result, errors.New("没有可撤销的操作")
	}
	op := a.opStack[len(a.opStack)-1]
	a.opStack = a.opStack[:len(a.opStack)-1]

	switch op.Type {
	case "copy":
		// Remove copies
		for _, t := range op.Targets {
			if err := os.Remove(t); err != nil {
				result.Errors = append(result.Errors, fmt.Sprintf("无法撤销复制 %s: %v", filepath.Base(t), err))
			}
		}
	case "move":
		// Move back from targets to original sources
		for i, t := range op.Targets {
			if i >= len(op.Sources) {
				break
			}
			os.MkdirAll(filepath.Dir(op.Sources[i]), 0755)
			if err := moveFile(t, op.Sources[i]); err != nil {
				result.Errors = append(result.Errors, fmt.Sprintf("无法撤销移动 %s: %v", filepath.Base(t), err))
			}
		}
	case "delete":
		// Restore from recycle bin
		for i, t := range op.Targets {
			if i >= len(op.Sources) {
				break
			}
			os.MkdirAll(filepath.Dir(op.Sources[i]), 0755)
			if err := moveFile(t, op.Sources[i]); err != nil {
				result.Errors = append(result.Errors, fmt.Sprintf("无法撤销删除 %s: %v", filepath.Base(t), err))
			}
		}
	case "rename":
		// 把新路径改回旧路径
		for i, t := range op.Targets {
			if i >= len(op.Sources) {
				break
			}
			if err := os.Rename(t, op.Sources[i]); err != nil {
				result.Errors = append(result.Errors, fmt.Sprintf("无法撤销重命名 %s: %v", filepath.Base(t), err))
			}
		}
	}
	result.Success = len(op.Targets) - len(result.Errors)
	return result, nil
}

// CanUndo reports whether undo is available
func (a *App) CanUndo() bool { return len(a.opStack) > 0 }

// OpenRecycleBin reveals the recycle bin folder in Explorer
func (a *App) OpenRecycleBin() error {
	os.MkdirAll(a.recycleDir, 0755)
	return openInExplorer(a.recycleDir)
}

// ---------- Helpers ----------

func (a *App) pushOp(op OpLog) {
	op.ID = fmt.Sprintf("%d", time.Now().UnixNano())
	op.Timestamp = time.Now().Format("2006-01-02 15:04:05")
	a.opStack = append(a.opStack, op)
}

func resolveConflict(src, dest string, policy ConflictPolicy) string {
	if _, err := os.Stat(dest); os.IsNotExist(err) {
		return dest
	}
	switch policy {
	case ConflictSkip:
		return ""
	case ConflictOverwrite:
		return dest
	default:
		return uniquePath(dest)
	}
}

// ---------- 拍摄参数（EXIF）读取 ----------
// PhotoInfo 是图片的可读拍摄参数；ISO 为 0 表示读取不到。
type PhotoInfo struct {
	Path         string `json:"path"`
	Name         string `json:"name"`
	ISO          int    `json:"iso"`
	Shutter      string `json:"shutter"`
	Aperture     string `json:"aperture"`
	Camera       string `json:"camera"`
	Lens         string `json:"lens"`
	FocalLength  string `json:"focalLength"`
	DateTime     string `json:"dateTime"`
	ExposureBias string `json:"exposureBias"`
	Error        string `json:"error,omitempty"`
}

type exifRational struct {
	Num int64
	Den int64
}

// GetPhotoInfo 批量读取图片拍摄参数，供前端按 ISO 等条件分组。
func (a *App) GetPhotoInfo(paths []string) ([]PhotoInfo, error) {
	infos := make([]PhotoInfo, 0, len(paths))
	for _, p := range paths {
		infos = append(infos, readPhotoInfo(p))
	}
	return infos, nil
}

func readPhotoInfo(path string) PhotoInfo {
	info := PhotoInfo{Path: path, Name: filepath.Base(path)}
	data, err := os.ReadFile(path)
	if err != nil {
		info.Error = err.Error()
		return info
	}
	tiff := extractExifTiff(data)
	if tiff == nil && isTiffHeader(data) {
		tiff = data
	}
	if tiff == nil {
		info.Error = "未找到 EXIF 数据"
		return info
	}
	tags, err := parseTiffTags(tiff)
	if err != nil {
		info.Error = err.Error()
		return info
	}
	info.ISO = tiffInt(tags[0x8827]) // ISOSpeedRatings
	info.Shutter = formatShutter(tiffRational(tags[0x829A]))
	info.Aperture = formatAperture(tiffRational(tags[0x829D]))
	camera := strings.TrimSpace(tiffString(tags[0x010F]) + " " + tiffString(tags[0x0110]))
	info.Camera = strings.Join(strings.Fields(camera), " ")
	info.Lens = strings.TrimSpace(tiffString(tags[0xA434]))
	info.FocalLength = formatFocal(tiffRational(tags[0x920A]))
	info.DateTime = tiffString(tags[0x9003])
	if info.DateTime == "" {
		info.DateTime = tiffString(tags[0x0132])
	}
	info.ExposureBias = formatBias(tiffRational(tags[0x9204]))
	return info
}

// extractExifTiff 从 JPEG 的 APP1/Exif 段中取出 TIFF 数据块
func extractExifTiff(data []byte) []byte {
	if len(data) < 4 || data[0] != 0xFF || data[1] != 0xD8 {
		return nil
	}
	pos := 2
	for pos+4 <= len(data) {
		if data[pos] != 0xFF {
			pos++
			continue
		}
		marker := data[pos+1]
		pos += 2
		if marker == 0xD8 || marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) {
			continue
		}
		if marker == 0xDA || marker == 0xD9 {
			break
		}
		if pos+2 > len(data) {
			break
		}
		length := int(binary.BigEndian.Uint16(data[pos:]))
		if length < 2 || pos+length > len(data) {
			break
		}
		if marker == 0xE1 && length >= 8 && string(data[pos+2:pos+8]) == "Exif\x00\x00" {
			return data[pos+8 : pos+length]
		}
		pos += length
	}
	return nil
}

func isTiffHeader(data []byte) bool {
	if len(data) < 4 {
		return false
	}
	return (data[0] == 'I' && data[1] == 'I' && data[2] == '*' && data[3] == 0) ||
		(data[0] == 'M' && data[1] == 'M' && data[2] == 0 && data[3] == '*')
}

func parseTiffTags(tiff []byte) (map[uint16]interface{}, error) {
	if len(tiff) < 8 {
		return nil, fmt.Errorf("EXIF 数据过短")
	}
	var bo binary.ByteOrder
	switch {
	case tiff[0] == 'I' && tiff[1] == 'I' && tiff[2] == '*' && tiff[3] == 0:
		bo = binary.LittleEndian
	case tiff[0] == 'M' && tiff[1] == 'M' && tiff[2] == 0 && tiff[3] == '*':
		bo = binary.BigEndian
	default:
		return nil, fmt.Errorf("未知 EXIF 字节序")
	}
	if bo.Uint16(tiff[2:]) != 42 {
		return nil, fmt.Errorf("无效 TIFF 标记")
	}
	tags := make(map[uint16]interface{})
	parseTiffIFD(tiff, bo, bo.Uint32(tiff[4:]), tags)
	if p, ok := tags[0x8769]; ok { // ExifIFDPointer
		if off, ok := p.(uint32); ok {
			parseTiffIFD(tiff, bo, off, tags)
		}
	}
	return tags, nil
}

func parseTiffIFD(tiff []byte, bo binary.ByteOrder, off uint32, tags map[uint16]interface{}) {
	if int(off)+2 > len(tiff) {
		return
	}
	n := int(bo.Uint16(tiff[off:]))
	for i := 0; i < n; i++ {
		e := int(off) + 2 + i*12
		if e+12 > len(tiff) {
			break
		}
		tag := bo.Uint16(tiff[e:])
		typ := bo.Uint16(tiff[e+2:])
		count := bo.Uint32(tiff[e+4:])
		size := tiffTypeSize(typ) * int(count)
		valOff := e + 8
		if size > 4 {
			valOff = int(bo.Uint32(tiff[e+8:]))
		}
		if v := decodeTiffValue(tiff, bo, typ, valOff, count); v != nil {
			tags[tag] = v
		}
	}
}

func tiffTypeSize(typ uint16) int {
	switch typ {
	case 1, 2, 6, 7: // BYTE ASCII SBYTE UNDEFINED
		return 1
	case 3, 8: // SHORT SSHORT
		return 2
	case 4, 9, 11: // LONG SLONG FLOAT
		return 4
	case 5, 10, 12: // RATIONAL SRATIONAL DOUBLE
		return 8
	}
	return 0
}

func decodeTiffValue(tiff []byte, bo binary.ByteOrder, typ uint16, off int, count uint32) interface{} {
	size := tiffTypeSize(typ)
	total := int(count) * size
	if size <= 0 || total <= 0 || off < 0 || off+total > len(tiff) {
		return nil
	}
	switch typ {
	case 1, 6, 7:
		return append([]byte(nil), tiff[off:off+total]...)
	case 2:
		b := tiff[off : off+total]
		if i := bytes.IndexByte(b, 0); i >= 0 {
			b = b[:i]
		}
		return string(b)
	case 3:
		arr := make([]uint16, count)
		for i := range arr {
			arr[i] = bo.Uint16(tiff[off+i*2:])
		}
		if len(arr) == 1 {
			return arr[0]
		}
		return arr
	case 4:
		arr := make([]uint32, count)
		for i := range arr {
			arr[i] = bo.Uint32(tiff[off+i*4:])
		}
		if len(arr) == 1 {
			return arr[0]
		}
		return arr
	case 5:
		arr := make([]exifRational, count)
		for i := range arr {
			arr[i] = exifRational{Num: int64(bo.Uint32(tiff[off+i*8:])), Den: int64(bo.Uint32(tiff[off+i*8+4:]))}
		}
		if len(arr) == 1 {
			return arr[0]
		}
		return arr
	case 9:
		arr := make([]int32, count)
		for i := range arr {
			arr[i] = int32(bo.Uint32(tiff[off+i*4:]))
		}
		if len(arr) == 1 {
			return arr[0]
		}
		return arr
	case 10:
		arr := make([]exifRational, count)
		for i := range arr {
			arr[i] = exifRational{Num: int64(int32(bo.Uint32(tiff[off+i*8:]))), Den: int64(int32(bo.Uint32(tiff[off+i*8+4:])))}
		}
		if len(arr) == 1 {
			return arr[0]
		}
		return arr
	}
	return nil
}

func tiffInt(v interface{}) int {
	switch x := v.(type) {
	case uint16:
		return int(x)
	case uint32:
		return int(x)
	case int32:
		return int(x)
	case int64:
		return int(x)
	case []uint16:
		if len(x) > 0 {
			return int(x[0])
		}
	case []uint32:
		if len(x) > 0 {
			return int(x[0])
		}
	}
	return 0
}

func tiffString(v interface{}) string {
	switch x := v.(type) {
	case string:
		return x
	case []byte:
		return strings.TrimRight(string(x), "\x00")
	}
	return ""
}

func tiffRational(v interface{}) exifRational {
	switch x := v.(type) {
	case exifRational:
		return x
	case []exifRational:
		if len(x) > 0 {
			return x[0]
		}
	}
	return exifRational{}
}

func rationalFloat(r exifRational) float64 {
	if r.Den == 0 {
		return 0
	}
	return float64(r.Num) / float64(r.Den)
}

func formatShutter(r exifRational) string {
	f := rationalFloat(r)
	if f <= 0 {
		return ""
	}
	if f < 1 {
		return "1/" + fmt.Sprintf("%d", int(float64(r.Den)/float64(r.Num)+0.5)) + " s"
	}
	return fmt.Sprintf("%.1f s", f)
}

func formatAperture(r exifRational) string {
	f := rationalFloat(r)
	if f <= 0 {
		return ""
	}
	s := strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.1f", f), "0"), ".")
	return "f/" + s
}

func formatFocal(r exifRational) string {
	f := rationalFloat(r)
	if f <= 0 {
		return ""
	}
	return fmt.Sprintf("%.0f mm", f)
}

func formatBias(r exifRational) string {
	f := rationalFloat(r)
	if f == 0 {
		return "0 EV"
	}
	if f > 0 {
		return "+" + fmt.Sprintf("%.1f", f) + " EV"
	}
	return fmt.Sprintf("%.1f EV", f)
}

func copyFile(src, dest string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dest)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	ce := out.Close()
	if err != nil {
		return err
	}
	if ce != nil {
		return ce
	}
	si, _ := os.Stat(src)
	di, _ := os.Stat(dest)
	if si != nil && di != nil && si.Size() != di.Size() {
		return errors.New("复制完整性校验失败：大小不一致")
	}
	return nil
}

func moveFile(src, dest string) error {
	if err := os.Rename(src, dest); err != nil {
		if cerr := copyFile(src, dest); cerr != nil {
			return cerr
		}
		return os.Remove(src)
	}
	return nil
}

func uniquePath(path string) string {
	if _, err := os.Stat(path); os.IsNotExist(err) {
		return path
	}
	ext := filepath.Ext(path)
	base := strings.TrimSuffix(path, ext)
	for i := 1; ; i++ {
		c := fmt.Sprintf("%s_%d%s", base, i, ext)
		if _, err := os.Stat(c); os.IsNotExist(err) {
			return c
		}
	}
}

// FileHash computes SHA-256 of a file (for dedup)
func (a *App) FileHash(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// Greet is a smoke-test method
func (a *App) Greet(name string) string {
	return fmt.Sprintf("Hello %s, PhotographyAssistant is ready.", name)
}
