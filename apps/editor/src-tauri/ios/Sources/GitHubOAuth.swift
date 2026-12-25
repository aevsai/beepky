import Foundation

// Keep credentials native. Never follow a redirect with a token or a draft.
final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

extension URLSession {
    // Retry a dropped connection once for reads and new device codes, never for writes or token rotation.
    func githubData(for request: URLRequest, retryDisconnect: Bool) async throws -> (Data, URLResponse) {
        do {
            return try await data(for: request, delegate: NoRedirect())
        } catch URLError.networkConnectionLost where retryDisconnect {
            try await Task.sleep(for: .seconds(1))
            return try await data(for: request, delegate: NoRedirect())
        }
    }
}

struct GitHubOAuth {
    static let configured: Self? = {
        guard let id = Bundle.main.object(forInfoDictionaryKey: "GitHubOAuthClientID") as? String,
            !id.isEmpty else { return nil }
        return Self(clientID: id)
    }()

    let clientID: String
    var session = URLSession(configuration: .ephemeral)

    struct Credential: Codable {
        let accessToken: String
        var refreshToken: String?
        var expiresAt: Date?

        static func stored(_ data: Data) throws -> Self {
            // Existing locations stored a raw fine-grained token.
            if let token = String(data: data, encoding: .utf8), token.hasPrefix("github_pat_") {
                return Self(accessToken: token)
            }
            return try JSONDecoder().decode(Self.self, from: data)
        }
    }

    struct Device: Decodable {
        let deviceCode, userCode: String
        let expiresIn, interval: Int
        let issued = Date()
        var deadline: Date { issued.addingTimeInterval(TimeInterval(expiresIn)) }
        enum CodingKeys: String, CodingKey { case deviceCode, userCode, expiresIn, interval }
    }

    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    private struct Response: Decodable {
        let error, accessToken, refreshToken: String?
        let interval, expiresIn: Int?

        func credential() throws -> Credential {
            guard error == nil, let accessToken, !accessToken.isEmpty else {
                throw Failure(message: "GitHub sign-in failed. Sign in again to reconnect.")
            }
            return Credential(
                accessToken: accessToken, refreshToken: refreshToken,
                expiresAt: expiresIn.map { Date().addingTimeInterval(TimeInterval($0)) })
        }
    }

    private func post<T: Decodable>(_ path: String, _ fields: [String: String]) async throws -> T {
        var request = URLRequest(url: URL(string: "https://github.com/login/\(path)")!, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("Beepky-iOS", forHTTPHeaderField: "User-Agent")
        var form = URLComponents()
        form.queryItems = [URLQueryItem(name: "client_id", value: clientID)]
            + fields.map { URLQueryItem(name: $0.key, value: $0.value) }
        request.httpBody = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
        let (data, response) = try await session.githubData(for: request, retryDisconnect: path == "device/code")
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        guard (response as? HTTPURLResponse)?.statusCode == 200,
            let result = try? decoder.decode(T.self, from: data)
        else { throw Failure(message: "GitHub sign-in is unavailable. Check the OAuth app’s device flow settings.") }
        return result
    }

    func start(includePrivate: Bool) async throws -> Device {
        let device: Device = try await post("device/code", ["scope": includePrivate ? "repo" : "public_repo"])
        guard !device.deviceCode.isEmpty, !device.userCode.isEmpty, device.interval > 0,
            device.expiresIn > device.interval else {
            throw Failure(message: "GitHub didn’t return a usable code. Try signing in again.")
        }
        return device
    }

    func authorize(_ device: Device, isActive: @MainActor () -> Bool = { true }) async throws -> Credential {
        var interval = device.interval
        polling: while device.deadline.timeIntervalSinceNow > TimeInterval(interval) {
            try await Task.sleep(for: .seconds(interval))
            guard Date() < device.deadline else { break }
            // iOS can suspend networking while the user is approving the code in another app.
            guard await isActive() else { continue }
            let response: Response
            do {
                response = try await post("oauth/access_token", [
                    "device_code": device.deviceCode, "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                ])
            } catch URLError.networkConnectionLost, URLError.notConnectedToInternet, URLError.timedOut {
                // Keep the same code and GitHub's polling interval until it expires or the user cancels.
                continue
            }
            switch response.error {
            case "authorization_pending": continue
            case "slow_down": interval = max(interval + 5, response.interval ?? 0)
            case "access_denied": throw Failure(message: "GitHub sign-in was declined.")
            case "expired_token": break polling
            default: return try response.credential()
            }
        }
        throw Failure(message: "This code expired. Sign in again for a new code.")
    }

    func refresh(_ token: String) async throws -> Credential {
        let response: Response = try await post("oauth/access_token", [
            "grant_type": "refresh_token", "refresh_token": token,
        ])
        return try response.credential()
    }
}
