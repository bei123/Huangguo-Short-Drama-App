import Foundation
import WebKit

/// 读取系统 WebView 默认 User-Agent。
/// uni.getSystemInfoSync().ua 在 App 上是 uni-app-x/x.xx，不能当本机 UA。
@objc public class SystemUA: NSObject {
	@objc public static func defaultUserAgent() -> String {
		if Thread.isMainThread {
			return readUA()
		}
		var out = ""
		DispatchQueue.main.sync {
			out = readUA()
		}
		return out
	}

	private static func readUA() -> String {
		let webView = WKWebView(frame: .zero)
		if let ua = webView.value(forKey: "userAgent") as? String {
			let t = ua.trimmingCharacters(in: .whitespacesAndNewlines)
			if t.count > 0 {
				return t
			}
		}
		return ""
	}
}
