// From ios/: swiftc Sources/GitHubOAuth.swift Tests/GitHubOAuthCheck.swift -o /tmp/beepky-oauth && /tmp/beepky-oauth
import Foundation
import os

private final class GitHubStub: URLProtocol {
    private static let polls = OSAllocatedUnfairLock(initialState: 0)
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        precondition(url.scheme == "https" && url.host == "github.com" && request.httpMethod == "POST")
        let stream = request.httpBodyStream ?? InputStream(data: request.httpBody!)
        stream.open()
        defer { stream.close() }
        var buffer = [UInt8](repeating: 0, count: 512)
        let count = stream.read(&buffer, maxLength: 512)
        let form = URLComponents(string: "?" + String(decoding: buffer.prefix(count), as: UTF8.self))!
        let fields = Dictionary(uniqueKeysWithValues: form.queryItems!.map { ($0.name, $0.value!) })
        precondition(fields.count <= 3 && fields["client_id"] == "test" && fields["client_secret"] == nil)
        let json: String
        switch url.path {
        case "/login/device/code":
            let scope = fields["scope"]!
            json = #"{"device_code":"\#(scope)","user_code":"ABCD-EFGH","expires_in":60,"interval":1}"#
        case "/login/oauth/access_token" where fields["grant_type"] == "refresh_token":
            precondition(fields["refresh_token"] == "one+&=")
            json = #"{"access_token":"second","refresh_token":"two","expires_in":28800}"#
        case "/login/oauth/access_token":
            precondition(fields["grant_type"] == "urn:ietf:params:oauth:grant-type:device_code")
            switch fields["device_code"] {
            case "public_repo":
                let attempt = Self.polls.withLock { $0 += 1; return $0 }
                json = attempt == 1 ? #"{"error":"authorization_pending"}"#
                    : #"{"access_token":"first","refresh_token":"one+&=","expires_in":28800}"#
            case "limited": json = #"{"error":"slow_down","interval":10}"#
            case "repo": json = #"{"error":"access_denied"}"#
            default: fatalError("Unexpected device code")
            }
        default: fatalError("Unexpected endpoint")
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
        client!.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client!.urlProtocol(self, didLoad: Data(json.utf8))
        client!.urlProtocolDidFinishLoading(self)
    }
}

@main struct GitHubOAuthCheck {
    static func main() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [GitHubStub.self]
        let oauth = GitHubOAuth(clientID: "test", session: URLSession(configuration: config))
        let device = try await oauth.start(includePrivate: false)
        precondition(device.userCode == "ABCD-EFGH" && device.deviceCode == "public_repo")
        let first = try await oauth.authorize(device)
        let saved = try GitHubOAuth.Credential.stored(JSONEncoder().encode(first))
        precondition(saved.accessToken == "first" && saved.expiresAt! > Date())
        let second = try await oauth.refresh(saved.refreshToken!)
        precondition(second.accessToken == "second" && second.refreshToken == "two")
        let legacy = try GitHubOAuth.Credential.stored(Data("github_pat_existing".utf8))
        precondition(legacy.accessToken == "github_pat_existing" && legacy.expiresAt == nil)
        let privateDevice = try await oauth.start(includePrivate: true)
        precondition(privateDevice.deviceCode == "repo")
        do {
            _ = try await oauth.authorize(privateDevice)
            fatalError("Denied sign-in succeeded")
        } catch let error as GitHubOAuth.Failure { precondition(error.message.contains("declined")) }
        let limited = GitHubOAuth.Device(deviceCode: "limited", userCode: "TEST", expiresIn: 5, interval: 1)
        do {
            _ = try await oauth.authorize(limited)
            fatalError("Polled beyond the code lifetime")
        } catch let error as GitHubOAuth.Failure { precondition(error.message.contains("expired")) }
        let cancelled = Task { try await oauth.authorize(device) }
        cancelled.cancel()
        do {
            _ = try await cancelled.value
            fatalError("Cancelled sign-in succeeded")
        } catch is CancellationError {}
    }
}
