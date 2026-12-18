package main

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"

	"github.com/go-ole/go-ole"
)

// 本文件用 Windows Shell 的 IShellItemImageFactory 提取系统缩略图/预览，
// 让 RAW(CR3/CR2/NEF/ARW/DNG...) 与视频(MP4/MOV...) 也能像系统看图一样显示。
// JPG/PNG 等标准格式仍走 app.go 的原生解码路径（无损、全尺寸）。

type shellGUID = ole.GUID

var (
	iidShellItem    = shellGUID{Data1: 0x43826D1E, Data2: 0xE718, Data3: 0x42EE, Data4: [8]byte{0xBC, 0x55, 0xA1, 0xE2, 0x61, 0xC3, 0x7B, 0xFE}}
	iidImageFactory = shellGUID{Data1: 0xBCC18B79, Data2: 0xBA16, Data3: 0x442F, Data4: [8]byte{0x80, 0xC4, 0x8A, 0x59, 0xC3, 0x0C, 0x46, 0x3B}}

	modShell32 = syscall.NewLazyDLL("shell32.dll")
	procCreateItem = modShell32.NewProc("SHCreateItemFromParsingName")

	modGdi32        = syscall.NewLazyDLL("gdi32.dll")
	procGetDIBits   = modGdi32.NewProc("GetDIBits")
	procGetObjectW  = modGdi32.NewProc("GetObjectW")
	procDeleteObj   = modGdi32.NewProc("DeleteObject")

	modUser32     = syscall.NewLazyDLL("user32.dll")
	procGetDC     = modUser32.NewProc("GetDC")
	procReleaseDC = modUser32.NewProc("ReleaseDC")

	modOle32          = syscall.NewLazyDLL("ole32.dll")
	procCoInitializeEx = modOle32.NewProc("CoInitializeEx")
)

type shellSIZE struct{ CX, CY int32 }

type imgFactoryVtbl struct {
	QueryInterface uintptr
	AddRef         uintptr
	Release        uintptr
	GetImage       uintptr
}
type imgFactory struct{ vtbl *imgFactoryVtbl }

type winBITMAP struct {
	BmType       int32
	BmWidth      int32
	BmHeight     int32
	BmWidthBytes int32
	BmPlanes     uint16
	BmBitsPixel  uint16
	BmBits       uintptr
}
type bitmapInfoHeader struct {
	BiSize          uint32
	BiWidth         int32
	BiHeight        int32
	BiPlanes        uint16
	BiBitCount      uint16
	BiCompression   uint32
	BiSizeImage     uint32
	BiXPelsPerMeter int32
	BiYPelsPerMeter int32
	BiClrUsed       uint32
	BiClrImportant  uint32
}
type bitmapInfo struct{ Header bitmapInfoHeader }

const (
	siiGBFThumbOnly    = 0x00000008
	siiGBFBiggerSizeOK = 0x00000040
	siiGBFResizeToFit  = 0x00000020
)

// shellExts 需要走系统 Shell 解码的扩展名（RAW / 视频 / 其他非标准格式）
var shellExts = map[string]bool{
	// 常见 RAW
	".cr3": true, ".cr2": true, ".crw": true, ".nef": true, ".nrw": true,
	".arw": true, ".srf": true, ".sr2": true, ".dng": true,
	".raf": true, ".rw2": true, ".pef": true, ".orf": true,
	".3fr": true, ".iiq": true, ".erf": true, ".mef": true,
	".mos": true, ".mrw": true, ".x3f": true, ".k25": true,
	".kdc": true, ".dcr": true, ".cs1": true,
	// 视频
	".mp4": true, ".mov": true, ".avi": true, ".mkv": true,
	".m4v": true, ".wmv": true, ".mpg": true, ".mpeg": true, ".mts": true,
}

// needsShellThumb 判断该路径是否需要系统 Shell 解码
func needsShellThumb(path string) bool {
	return shellExts[strings.ToLower(filepath.Ext(path))]
}

// shellThumbnailDataURL 用系统 Shell 取指定文件的预览图，返回 JPEG data URL。
// maxSize 是期望最长边；BIGGERSIZEOK 允许系统返回更大尺寸以提高清晰度。
func shellThumbnailDataURL(path string, maxSize int) (string, error) {
	// COM STA 对象只能在初始化它的 OS 线程上使用；绑定方法运行在可跨线程迁移的
	// goroutine 上，必须锁定 OS 线程，否则 Shell 调用会随机失败。
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if maxSize <= 0 {
		maxSize = 512
	}
	// Shell COM 需要 STA。若本线程尚未初始化则初始化，并在退出时配对释放。
	// S_OK(0)/S_FALSE(1) 都表示本调用持有一次初始化计数，需要配对 CoUninitialize；
	// RPC_E_CHANGED_MODE(0x80010106) 表示已以其它模式初始化，本次不动用。
	hrCo, _, _ := procCoInitializeEx.Call(0, uintptr(ole.COINIT_APARTMENTTHREADED))
	needUninit := hrCo == 0 || hrCo == 1
	if needUninit {
		defer ole.CoUninitialize()
	}

	p16, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return "", err
	}
	var psi unsafe.Pointer
	hr, _, _ := procCreateItem.Call(uintptr(unsafe.Pointer(p16)), 0,
		uintptr(unsafe.Pointer(&iidShellItem)), uintptr(unsafe.Pointer(&psi)))
	if hr != 0 || psi == nil {
		return "", fmt.Errorf("SHCreateItemFromParsingName hr=0x%x", uint32(hr))
	}
	iu := (*ole.IUnknown)(psi)
	defer iu.Release()

	pfUnk, err := iu.QueryInterface(&iidImageFactory)
	if err != nil {
		return "", fmt.Errorf("查询图像工厂失败: %w", err)
	}
	defer pfUnk.Release()
	pf := (*imgFactory)(unsafe.Pointer(pfUnk))

	sz := shellSIZE{CX: int32(maxSize), CY: int32(maxSize)}
	// x64 ABI：8 字节结构体按值打包进单个寄存器（低32=CX，高32=CY）
	szVal := uintptr(uint64(uint32(sz.CX)) | uint64(uint32(sz.CY))<<32)
	flags := uintptr(siiGBFBiggerSizeOK | siiGBFResizeToFit)
	var hbm uintptr
	ret, _, _ := syscall.Syscall6(pf.vtbl.GetImage, 4,
		uintptr(unsafe.Pointer(pf)), szVal, flags, uintptr(unsafe.Pointer(&hbm)), 0, 0)
	if ret != 0 || hbm == 0 {
		return "", fmt.Errorf("系统缩略图获取失败 hr=0x%x", uint32(ret))
	}
	defer procDeleteObj.Call(hbm)

	img, err := hbitmapToImage(hbm)
	if err != nil {
		return "", err
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 82}); err != nil {
		return "", err
	}
	return "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(buf.Bytes()), nil
}

func hbitmapToImage(hbm uintptr) (*image.RGBA, error) {
	var bm winBITMAP
	r, _, _ := procGetObjectW.Call(hbm, unsafe.Sizeof(bm), uintptr(unsafe.Pointer(&bm)))
	if r == 0 {
		return nil, fmt.Errorf("GetObject 失败")
	}
	w, h := int(bm.BmWidth), int(bm.BmHeight)
	if w <= 0 || h <= 0 {
		return nil, fmt.Errorf("无效的位图尺寸 %dx%d", w, h)
	}
	hdc, _, _ := procGetDC.Call(0)
	defer procReleaseDC.Call(0, hdc)
	bi := bitmapInfo{}
	bi.Header.BiSize = uint32(unsafe.Sizeof(bi.Header))
	bi.Header.BiWidth = int32(w)
	bi.Header.BiHeight = -int32(h) // 顶向下
	bi.Header.BiPlanes = 1
	bi.Header.BiBitCount = 32
	bi.Header.BiCompression = 0 // BI_RGB
	buf := make([]byte, w*h*4)
	r, _, _ = procGetDIBits.Call(hdc, hbm, 0, uintptr(h),
		uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&bi)), 0)
	if r == 0 {
		return nil, fmt.Errorf("GetDIBits 失败")
	}
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			i := (y*w + x) * 4
			b, g, rr := buf[i], buf[i+1], buf[i+2]
			img.SetRGBA(x, y, color.RGBA{R: rr, G: g, B: b, A: 255})
		}
	}
	return img, nil
}
