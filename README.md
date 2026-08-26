# Bộ Trợ Lý Kế Toán & Thuế Tự Động Toàn Diện

Ứng dụng web đóng gói trong **1 file HTML duy nhất**, chạy hoàn toàn trên trình duyệt (không backend, không cài đặt) — hỗ trợ 3 nhóm công việc kế toán/thuế hay lặp lại hàng tháng.

## Chức năng

### 1. Pipeline Hóa Đơn Thuế (Tab 1)
Tự động đăng nhập `hoadondientu.gdt.gov.vn`, lấy toàn bộ hóa đơn mua vào/bán ra trong kỳ, tải XML gốc chính thức (kèm bản xem HTML), lập Bảng Kê Excel (có dòng Tổng Cộng, tô màu cảnh báo, phân loại hóa đơn hủy/điều chỉnh/thay thế), và tra soát rủi ro MST đối tác (đang hoạt động / tạm ngừng / bỏ trốn).

Hỗ trợ:
- Chọn/bỏ từng hóa đơn trước khi tải
- Chế độ "Chỉ lấy Excel" (bỏ qua XML, chạy nhanh)
- Lưu trực tiếp vào thư mục trên máy, tự bỏ qua hóa đơn đã tải (Chrome/Edge)

### 2. Tra Cứu MST Excel (Tab 2)
Tải lên file Excel bất kỳ có cột MST → tự động điền tên công ty, địa chỉ, cơ quan thuế, trạng thái hoạt động vào file. Có cache 7 ngày, chế độ chỉ điền ô trống (an toàn, không ghi đè).

### 3. OCR Phiếu Nhập Kho (Tab 3)
Chụp ảnh phiếu nhập kho/hóa đơn bán lẻ/phiếu viết tay → AI (Gemini hoặc Claude) trích xuất thành bảng Excel có thể chỉnh sửa trực tiếp.

## Cài đặt & chạy

### Cách 1 — Phần mềm cài đặt (khuyến nghị)

Đóng gói bằng Electron thành 1 ứng dụng Windows thật (`.exe`), có icon riêng, shortcut Start Menu/Desktop — **không cần mở trình duyệt, không cần tự chạy `proxy.js`** (đã gộp sẵn bên trong, tự khởi động khi mở app).

- Người dùng cuối: chạy file cài đặt trong `dist_installer\` (vd. `BoTroLyKeToanThue Setup 1.0.0.exe`), cài xong mở từ Start Menu/Desktop như phần mềm bình thường.
- Người phát triển (build lại sau khi sửa code):
  ```
  npm install        # chỉ cần chạy 1 lần đầu (hoặc khi đổi phiên bản electron)
  npm run dist        # đóng gói ra dist_installer\...Setup....exe
  ```
  Muốn chạy thử nhanh không cần đóng gói: `npm start`.

### Cách 2 — Web thuần (không cài đặt), như bản gốc

1. Cần có [Node.js](https://nodejs.org/) đã cài trên máy (chỉ dùng cho proxy CORS của Tab 1).
2. Bấm đúp file **`Chay_App.bat`** — tự khởi động proxy và mở app trong trình duyệt.
   - Hoặc chạy tay: `node proxy.js`, rồi mở `BoTroLyKeToanThue.html`.
3. (Tùy chọn) Muốn proxy tự chạy ngầm mỗi khi mở máy: copy `start_proxy_hidden.vbs` vào thư mục Startup của Windows (`shell:startup`).

Tab 2 và Tab 3 không cần proxy, mở file HTML (Cách 2) hoặc app (Cách 1) là dùng được ngay.

## Vì sao cần proxy.js cho Tab 1?

Cổng `hoadondientu.gdt.gov.vn` chặn CORS và yêu cầu cookie phiên (chống bot), nên trình duyệt không gọi thẳng được. `proxy.js` chạy cục bộ trên máy bạn, chuyển tiếp request (không có bên thứ ba nào tham gia).

## Giới hạn đã biết

- Tra soát rủi ro MST dùng API miễn phí của VietQR, có giới hạn số lượt/ngày. App tự dùng cache + nguồn dự phòng (esgoo.net, chỉ tên/địa chỉ) khi VietQR quá tải.
- Một số mã trạng thái hóa đơn (`tthai`, `ttxly`) được suy luận từ vị trí trong dropdown của cổng Thuế, đã kiểm chứng 1 phần qua dữ liệu thực tế — có thể cần hiệu chỉnh thêm nếu phát hiện sai lệch.

## Công nghệ

Tailwind CSS, [xlsx-js-style](https://github.com/gitbrent/xlsx-js-style) (fork SheetJS hỗ trợ ghi màu ô), JSZip, FileSaver.js, Lucide Icons — toàn bộ qua CDN, không build step cho phần giao diện. Bản đóng gói cài đặt dùng [Electron](https://www.electronjs.org/) + [electron-builder](https://www.electron.build/) (`main.js`, `package.json`) — `main.js` chứa lại đúng logic proxy của `proxy.js`, tự chạy nền khi mở app.
