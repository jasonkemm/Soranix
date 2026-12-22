import Foundation

/* The page's HTTP requests, made here so no browser rule (CORS, cookies, the User-Agent) is in the way,
   as Capacitor's CapacitorHttp did. The page asks with { url, method, headers, params, data, dataType,
   responseType, connectTimeout, readTimeout, disableRedirects } and gets { status, headers, url, data, error? }. */
enum NativeHttp {
    private static let noRedirect = NoRedirect()
    private static let plain = URLSession(configuration: .ephemeral)
    private static let stay = URLSession(configuration: .ephemeral, delegate: noRedirect, delegateQueue: nil)

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest q: URLRequest, completionHandler done: @escaping (URLRequest?) -> Void) { done(nil) }
    }

    static func handle(_ method: String, _ call: Call) {
        guard method == "request" else { call.reject("no method " + method); return }
        let a = call.args
        guard var comps = URLComponents(string: call.string("url")) else { call.reject("not a web address"); return }
        if let params = a["params"] as? [String: Any], !params.isEmpty {
            comps.queryItems = (comps.queryItems ?? []) + params.flatMap { k, v -> [URLQueryItem] in
                if let list = v as? [Any] { return list.map { URLQueryItem(name: k, value: "\($0)") } }
                return [URLQueryItem(name: k, value: "\(v)")]
            }
        }
        guard let url = comps.url else { call.reject("not a web address"); return }
        var req = URLRequest(url: url)
        req.httpMethod = call.string("method", "GET").uppercased()
        var headers = (a["headers"] as? [String: Any] ?? [:]).mapValues { "\($0)" }
        // (a web view won't let JavaScript set a request's User-Agent: the page sends it as x-cap-user-agent)
        if let k = headers.keys.first(where: { $0.lowercased() == "x-cap-user-agent" }) {
            let ua = headers.removeValue(forKey: k)
            headers = headers.filter { $0.key.lowercased() != "user-agent" }
            if let ua = ua { headers["User-Agent"] = ua }
        }
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        if let t = a["connectTimeout"] as? Double, t > 0 { req.timeoutInterval = t / 1000 }
        if ["POST", "PUT", "PATCH", "DELETE"].contains(req.httpMethod ?? ""), let data = a["data"], !(data is NSNull) {
            let type = (headers.first { $0.key.lowercased() == "content-type" }?.value ?? "").lowercased()
            if let s = data as? String { req.httpBody = Data(s.utf8) }
            else if type.contains("x-www-form-urlencoded"), let o = data as? [String: Any] {
                var f = URLComponents(); f.queryItems = o.map { URLQueryItem(name: $0.key, value: "\($0.value)") }
                req.httpBody = Data((f.percentEncodedQuery ?? "").utf8)
            } else if let d = try? JSONSerialization.data(withJSONObject: data, options: [.fragmentsAllowed]) {
                req.httpBody = d
                if type.isEmpty { req.setValue("application/json", forHTTPHeaderField: "Content-Type") }
            }
        }
        let session = (a["disableRedirects"] as? Bool == true) ? stay : plain
        let responseType = call.string("responseType", "text")
        session.dataTask(with: req) { data, response, error in
            if let error = error { call.reject(error.localizedDescription); return }
            guard let r = response as? HTTPURLResponse else { call.reject("no answer"); return }
            var out = [String: String]()
            for (k, v) in r.allHeaderFields { out["\(k)"] = "\(v)" }
            let type = (out.first { $0.key.lowercased() == "content-type" }?.value ?? "").lowercased()
            let bytes = data ?? Data()
            var body: Any
            if responseType == "arraybuffer" || responseType == "blob" { body = bytes.base64EncodedString() }
            else if responseType == "json" || type.contains("json"), let j = try? JSONSerialization.jsonObject(with: bytes, options: [.fragmentsAllowed]) { body = j }
            else { body = String(data: bytes, encoding: .utf8) ?? String(decoding: bytes, as: UTF8.self) }
            var result: [String: Any] = ["status": r.statusCode, "headers": out, "url": r.url?.absoluteString ?? url.absoluteString, "data": body]
            if r.statusCode >= 400 && !bytes.isEmpty { result["error"] = true }
            call.resolve(result)
        }.resume()
    }
}
