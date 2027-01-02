import Foundation
import Security
import SwiftUI

enum GitHub {
    private static let session = URLSession(configuration: .ephemeral)
    private static func key(_ id: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "app.beepky.github", kSecAttrAccount as String: id,
        ]
    }

    static func remember(_ credential: GitHubOAuth.Credential, id: String) throws {
        var entry = key(id)
        entry[kSecValueData as String] = try JSONEncoder().encode(credential)
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        guard SecItemAdd(entry as CFDictionary, nil) == errSecSuccess else {
            throw LocationError("Could not save your GitHub token in Keychain.")
        }
    }

    static func forget(_ id: String) throws {
        let status = SecItemDelete(key(id) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw LocationError("Unlock the device and try disconnecting again.")
        }
    }

    // A refresh token is single-use. Concurrent previews must share the same rotation.
    private actor Credentials {
        private var refreshing: [String: Task<String, Error>] = [:]

        func token(_ id: String) async throws -> String {
            if let task = refreshing[id] { return try await task.value }
            var query = key(id)
            query[kSecReturnData as String] = true
            var item: CFTypeRef?
            guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
                let data = item as? Data, let value = try? GitHubOAuth.Credential.stored(data)
            else {
                throw LocationError("Unlock the device or reconnect this GitHub repository.")
            }
            guard let expiry = value.expiresAt, expiry.timeIntervalSinceNow < 60 else { return value.accessToken }
            guard let oauth = GitHubOAuth.configured, let refresh = value.refreshToken else {
                throw LocationError("GitHub sign-in expired. Reconnect this repository.")
            }
            let task = Task {
                let next = try await oauth.refresh(refresh)
                let update = [kSecValueData as String: try JSONEncoder().encode(next)]
                // Never recreate a credential if the branch was disconnected during refresh.
                guard SecItemUpdate(key(id) as CFDictionary, update as CFDictionary) == errSecSuccess else {
                    throw LocationError("Could not update GitHub access. Reconnect this repository.")
                }
                return next.accessToken
            }
            refreshing[id] = task
            defer { refreshing[id] = nil }
            return try await task.value
        }
    }
    private static let credentials = Credentials()

    struct Account: Decodable { let login: String }
    struct Repo: Decodable {
        let fullName, defaultBranch: String
        enum CodingKeys: String, CodingKey {
            case fullName = "full_name"
            case defaultBranch = "default_branch"
        }
    }
    struct Branch: Decodable {
        struct Tip: Decodable { let sha: String }
        let name: String
        let commit: Tip
    }

    static func createBranch(_ name: String, from base: Branch, repo: Repo, token: String) async throws {
        guard !token.isEmpty, !name.isEmpty, name.utf8.count <= 255,
            name != base.name, !name.hasPrefix("-"), !name.contains(".."), !name.contains("@{"),
            !name.hasSuffix("."), !name.contains(where: { $0.isWhitespace || "~^:?*[\\".contains($0) }),
            name.split(separator: "/", omittingEmptySubsequences: false).allSatisfy({
                !$0.isEmpty && !$0.hasPrefix(".") && !$0.hasSuffix(".lock")
            })
        else { throw LocationError("Choose a different branch name, such as docs/new-guide.") }
        var request = makeRequest("repos/\(repo.fullName)/git/refs", token: token, path: [], ref: nil)
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(["ref": "refs/heads/\(name)", "sha": base.commit.sha])
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        _ = try await send(request)
    }
    private struct Item: Decodable {
        let name, type, sha: String
        let content, encoding: String?
        let size: Int
    }
    private struct Commit: Decodable { let content: Item }
    struct Profile: Codable {
        let id: Int
        let login: String
    }
    private struct Change: Decodable {
        struct Details: Decodable {
            struct Author: Decodable { let name, date: String }
            let message: String
            let author: Author
        }
        let sha: String
        let commit: Details
        let author: Profile?
    }
    struct Version: Encodable {
        let hash, author, time, subject: String
        let profile: Profile?
        let paths: [String]
        let total = 1
    }
    struct Review: Decodable {
        let id, endpoint: String
        let body: String?
    }

    static func makeRequest(
        _ endpoint: String, token: String, path: [String], ref: String?, page: Int? = nil
    ) -> URLRequest {
        var url = URL(string: "https://api.github.com/")!.appendingPathComponent(endpoint)
        for name in path { url.append(component: name) }
        if let page {
            url.append(queryItems: [
                URLQueryItem(name: "per_page", value: "100"),
                URLQueryItem(name: "page", value: String(page)),
            ])
        }
        if let ref { url.append(queryItems: [URLQueryItem(name: "ref", value: ref)]) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        request.setValue("Beepky-iOS", forHTTPHeaderField: "User-Agent")
        if !token.isEmpty { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return request
    }

    static func api<T: Decodable>(
        _ type: T.Type, _ endpoint: String, token: String,
        path: [String] = [], ref: String? = nil, page: Int? = nil,
        body: [String: String]? = nil, query: [URLQueryItem] = []
    ) async throws -> T {
        var request = makeRequest(endpoint, token: token, path: path, ref: ref, page: page)
        if !query.isEmpty { request.url?.append(queryItems: query) }
        if let body {
            request.httpMethod = "PUT"
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return try JSONDecoder().decode(T.self, from: await send(request))
    }

    static func send(_ request: URLRequest) async throws -> Data {
        let (data, response) = try await session.githubData(for: request, retryDisconnect: request.httpMethod == "GET")
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200, 201: return data
        case 401: throw LocationError("GitHub rejected this sign-in. Reconnect the repository and sign in again.")
        case 403, 429:
            if let http = response as? HTTPURLResponse,
                http.value(forHTTPHeaderField: "X-RateLimit-Remaining") == "0",
                let reset = http.value(forHTTPHeaderField: "X-RateLimit-Reset").flatMap(TimeInterval.init)
            {
                let time = Date(timeIntervalSince1970: reset).formatted(date: .omitted, time: .shortened)
                throw LocationError("GitHub API limit reached. Try again after \(time).")
            }
            throw LocationError(
                "Check GitHub Contents or Pull requests permissions, branch protections and API rate limits.")
        case 409, 422:
            if request.httpMethod == "POST" {
                throw LocationError(
                    "GitHub rejected the request. Refresh and check your branches, review and permissions.")
            }
            throw LocationError(
                "GitHub rejected this change. Pull the latest version and review your draft before retrying.")
        case 404:
            throw LocationError("GitHub couldn't find this item. Check the repository, branch and access permissions.")
        default: throw LocationError("GitHub couldn't complete the request. Check the repository before retrying.")
        }
    }

    // Called only by the typed Rust GitHub command, never by mobile_location.
    static func review(_ root: Location, _ operation: Review) async throws -> Reply {
        let base = "repos/\(root.name)"
        guard root.branch != nil, let parts = URLComponents(string: operation.endpoint),
            parts.path == base || parts.path.hasPrefix(base + "/"),
            !parts.path.split(separator: "/").contains(".."), parts.scheme == nil, parts.host == nil
        else { throw LocationError("Reconnect this GitHub branch.") }
        let token = root.account == nil ? "" : try await credentials.token(root.id)
        var request = makeRequest(parts.path, token: token, path: [], ref: nil)
        if let items = parts.queryItems { request.url?.append(queryItems: items) }
        if let body = operation.body {
            guard !token.isEmpty, body.utf8.count <= 65536 else {
                throw LocationError("Sign in to post to GitHub.")
            }
            request.httpMethod = "POST"
            request.httpBody = Data(body.utf8)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let data = try await send(request)
        guard data.count <= 4 * 1024 * 1024 else { throw LocationError("Review too large. Open it on GitHub.") }
        return Reply(content: String(decoding: data, as: UTF8.self))
    }

    static func access(_ root: Location, path: [String], request: Request) async throws -> Reply {
        guard let branch = root.branch else { throw LocationError("Choose a GitHub branch.") }
        let token = root.account == nil ? "" : try await credentials.token(root.id)
        let endpoint = "repos/\(root.name)/contents"
        if request.action == .head {
            let tip = try await api(Branch.self, "repos/\(root.name)/branches", token: token, path: [branch])
            return Reply(version: tip.commit.sha)
        }
        // Pin cached metadata to the checked commit, even if the branch moves mid-load.
        var ref = branch
        if request.action == .snapshot || (request.version != nil &&
            [.match, .list, .tree, .history, .title, .icon].contains(request.action)) {
            guard let hash = request.version, hash.count == 40, hash.allSatisfy(\.isHexDigit) else {
                throw LocationError("Select a version from file history.")
            }
            ref = hash
        }
        if request.action == .history {
            let file = path.joined(separator: "/")
            var query = [
                URLQueryItem(name: "sha", value: ref),
                URLQueryItem(name: "per_page", value: request.latestOnly == true ? "1" : "80"),
            ]
            if !file.isEmpty { query.append(URLQueryItem(name: "path", value: file)) }
            let changes = try await api(
                [Change].self, "repos/\(root.name)/commits", token: token, query: query)
            let formatter = ISO8601DateFormatter()
            return Reply(
                history: changes.map { change in
                    let author = change.commit.author
                    let time = formatter.date(from: author.date)?.timeIntervalSince1970 ?? 0
                    return Version(
                        hash: change.sha, author: author.name, time: String(time),
                        subject: String(change.commit.message.prefix(512).prefix(while: { !$0.isNewline })),
                        profile: change.author, paths: file.isEmpty ? [] : [file])
                })
        }
        if [.tree, .changes, .blame, .publish, .merge].contains(request.action) {
            return try await work(root, branch: ref, token: token, path: path, request: request)
        }
        if request.action == .title || request.action == .icon || request.action == .image {
            let image = request.action == .image
            let limit = image ? maxImageBytes + 1 : request.prefixBytes
            var query = makeRequest(endpoint, token: token, path: path, ref: ref)
            query.setValue("application/vnd.github.raw+json", forHTTPHeaderField: "Accept")
            query.setValue("bytes=0-\(limit - 1)", forHTTPHeaderField: "Range")
            let (bytes, response) = try await session.bytes(for: query, delegate: NoRedirect())
            defer { bytes.task.cancel() }
            guard let http = response as? HTTPURLResponse, [200, 206].contains(http.statusCode) else {
                throw LocationError("GitHub couldn't load this preview.")
            }
            // Some responses ignore Range. Bound both image and title reads locally.
            var data = Data()
            for try await byte in bytes.prefix(limit) { data.append(byte) }
            if image {
                guard data.count <= maxImageBytes else { throw LocationError("Media exceeds 10 MiB.") }
                return Reply(content: data.base64EncodedString())
            }
            return Reply(content: String(decoding: data, as: UTF8.self))
        }
        if request.listing {
            let items = try await api([Item].self, endpoint, token: token, path: path, ref: ref)
            guard items.count < 1000 else {
                throw LocationError("This folder exceeds GitHub’s directory listing limit.")
            }
            return Reply(
                entries: items.compactMap { item in
                    guard !item.name.hasPrefix("."),
                        item.type == "dir" || (item.type == "file" && request.includes(item.name))
                    else { return nil }
                    return Entry(name: item.name, directory: item.type == "dir")
                })
        }
        if request.action == .save {
            guard !token.isEmpty, let version = request.version, let content = request.content,
                let message = request.message?.trimmingCharacters(in: .whitespacesAndNewlines),
                !message.isEmpty, message.count <= 240
            else {
                throw LocationError("Sign in and enter a commit message before pushing.")
            }
            // GitHub checks the original blob SHA atomically when updating the branch.
            let commit = try await api(
                Commit.self, endpoint, token: token, path: path,
                body: [
                    "branch": branch, "message": message, "sha": version,
                    "content": Data(content.utf8).base64EncodedString(),
                ])
            return Reply(version: commit.content.sha)
        }
        let item = try await api(Item.self, endpoint, token: token, path: path, ref: ref)
        guard item.type == "file", item.encoding == "base64", item.size <= maxBytes,
            let content = item.content, let data = Data(base64Encoded: content, options: .ignoreUnknownCharacters),
            data.count == item.size, let text = String(data: data, encoding: .utf8), !text.contains("\0")
        else {
            throw LocationError("Choose a UTF-8 text document up to 512 KB.")
        }
        return Reply(content: text, version: item.sha)
    }
}

struct GitHubPicker: View {
    let finish: (Location?, GitHubOAuth.Credential) -> Void
    @Environment(\.openURL) private var openURL
    @State private var credential = GitHubOAuth.Credential(accessToken: "")
    @State private var personalToken = ""
    @State private var includePrivate = false
    @State private var device: GitHubOAuth.Device?
    private var token: String { credential.accessToken }
    @State private var account: String?
    @State private var address = ""
    @State private var repos: [GitHub.Repo] = []
    @State private var selected: GitHub.Repo?
    @State private var branches: [GitHub.Branch] = []
    @State private var nextPage: Int?
    @State private var from = ""
    @State private var newBranch = ""
    @State private var confirming = false
    @State private var loading = false
    @State private var error: String?

    @MainActor private func load(_ operation: @escaping @MainActor () async throws -> Void) {
        loading = true
        error = nil
        Task {
            defer { loading = false }
            do { try await operation() } catch { self.error = error.localizedDescription }
        }
    }

    private func signIn(_ value: GitHubOAuth.Credential) async throws {
        let user = try await GitHub.api(GitHub.Account.self, "user", token: value.accessToken)
        let list = try await GitHub.api([GitHub.Repo].self, "user/repos", token: value.accessToken, page: 1)
        try Task.checkCancellation()
        credential = value
        personalToken = ""
        repos = list
        account = user.login
    }

    private func choose(_ repo: GitHub.Repo) async throws {
        let endpoint = "repos/\(repo.fullName)/branches"
        var list = try await GitHub.api([GitHub.Branch].self, endpoint, token: token, page: 1)
        guard !list.isEmpty else { throw LocationError("This repository has no branches yet.") }
        nextPage = list.count == 100 ? 2 : nil
        // The default branch may be many pages into GitHub’s alphabetical list.
        let primary: GitHub.Branch
        if let index = list.firstIndex(where: { $0.name == repo.defaultBranch }) {
            primary = list.remove(at: index)
        } else {
            primary = try await GitHub.api(GitHub.Branch.self, endpoint, token: token, path: [repo.defaultBranch])
        }
        selected = repo
        branches = [primary] + list
        from = primary.name
        newBranch = ""
    }

    var body: some View {
        NavigationStack {
            Form {
                if let device {
                    Section {
                        Text(device.userCode).font(.title.monospaced()).textSelection(.enabled)
                        Button("Copy code and open GitHub") {
                            UIPasteboard.general.setItems(
                                [["public.utf8-plain-text": device.userCode]],
                                options: [.localOnly: true, .expirationDate: device.deadline])
                            openURL(URL(string: "https://github.com/login/device")!)
                        }
                        ProgressView("Waiting for GitHub…")
                        Button("Cancel sign-in") { self.device = nil }
                    } footer: {
                        Text("Enter this code only at github.com/login/device. Approve Beepky, then return here.")
                    }
                } else if let repo = selected {
                    if account != nil, let base = branches.first(where: { $0.name == from }) {
                        Section {
                            DisclosureGroup("New branch") {
                                Picker("From", selection: $from) {
                                    ForEach(branches, id: \.name) { branch in Text(branch.name).tag(branch.name) }
                                }
                                TextField("Branch name", text: $newBranch)
                                Button("Create on GitHub…") { confirming = true }
                                    .disabled(
                                        newBranch.isEmpty || branches.contains(where: { $0.name == newBranch })
                                    )
                                    .confirmationDialog(
                                        "Create \(newBranch) in \(repo.fullName) from \(base.name) at \(base.commit.sha.prefix(7))?",
                                        isPresented: $confirming, titleVisibility: .visible
                                    ) {
                                        Button("Create branch") {
                                            let name = newBranch
                                            load {
                                                try await GitHub.createBranch(
                                                    name, from: base, repo: repo, token: token)
                                                finish(
                                                    Location(name: repo.fullName, branch: name, account: account),
                                                    credential)
                                            }
                                        }
                                    } message: {
                                        Text("This adds a remote branch. It does not publish any open draft.")
                                    }
                            }
                        }
                    }
                    Section(repo.fullName) {
                        ForEach(branches, id: \.name) { branch in
                            Button {
                                finish(
                                    Location(name: repo.fullName, branch: branch.name, account: account), credential)
                            } label: {
                                HStack {
                                    Text(branch.name)
                                    if branch.name == repo.defaultBranch {
                                        Text("Default").foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                        if let page = nextPage {
                            Button("More branches") {
                                load {
                                    let next = try await GitHub.api(
                                        [GitHub.Branch].self, "repos/\(repo.fullName)/branches", token: token,
                                        page: page)
                                    nextPage = next.count == 100 ? page + 1 : nil
                                    let loaded = Set(branches.map(\.name))
                                    branches += next.filter { !loaded.contains($0.name) }
                                }
                            }
                        }
                    }
                } else {
                    if account == nil, let oauth = GitHubOAuth.configured {
                        Section {
                            Toggle("Include private repositories", isOn: $includePrivate)
                            Button("Sign in with GitHub") {
                                load { device = try await oauth.start(includePrivate: includePrivate) }
                            }
                        } footer: {
                            Text(includePrivate
                                ? "GitHub grants broad read and write access to public and private repositories, not just the branch you choose."
                                : "GitHub grants read and write access to public repositories. To browse without signing in, enter a repository below.")
                        }
                    } else if account == nil {
                        Section {
                            SecureField("Fine-grained access token", text: $personalToken)
                            Button("Sign in with token") {
                                load {
                                    let token = personalToken.trimmingCharacters(in: .whitespacesAndNewlines)
                                    guard token.hasPrefix("github_pat_"),
                                        token.allSatisfy({
                                            $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_")
                                        })
                                    else {
                                        throw LocationError(
                                            "Use a fine-grained GitHub token starting with github_pat_.")
                                    }
                                    try await signIn(.init(accessToken: token))
                                }
                            }.disabled(personalToken.isEmpty)
                            Link(
                                "Create a token on GitHub ↗",
                                destination: URL(
                                    string:
                                        "https://github.com/settings/personal-access-tokens/new?name=Beepky&contents=write"
                                )!)
                        } footer: {
                            Text(
                                "Grant Contents read access to browse, or read and write to push and create branches. For reviews, add Pull requests read or write access. The token stays in Keychain on this device when you add a branch."
                            )
                        }
                    }
                    if personalToken.isEmpty {
                        Section(account == nil ? "Public repository · read only" : "Open by name") {
                            TextField("owner/repository or GitHub URL", text: $address)
                            Button("Choose branch") {
                                load {
                                    var slug = address.trimmingCharacters(in: .whitespacesAndNewlines)
                                    if slug.hasPrefix("https://github.com/") {
                                        slug.removeFirst("https://github.com/".count)
                                    }
                                    if slug.hasSuffix("/") { slug.removeLast() }
                                    if slug.hasSuffix(".git") { slug.removeLast(4) }
                                    guard slug.wholeMatch(of: #/[a-zA-Z0-9-]+/[a-zA-Z0-9_.-]+/#) != nil,
                                        !slug.hasSuffix("/."), !slug.hasSuffix("/..")
                                    else {
                                        throw LocationError("Enter owner/repository or its GitHub.com URL.")
                                    }
                                    let repo = try await GitHub.api(
                                        GitHub.Repo.self, "repos/\(slug)", token: token)
                                    try await choose(repo)
                                }
                            }.disabled(address.isEmpty)
                        }
                    }
                    if let account {
                        Section("Repositories · @\(account)") {
                            ForEach(repos, id: \.fullName) { repo in
                                Button(repo.fullName) { load { try await choose(repo) } }
                            }
                            if !repos.isEmpty && repos.count.isMultiple(of: 100) {
                                Button("More repositories") {
                                    load {
                                        let next = try await GitHub.api(
                                            [GitHub.Repo].self, "user/repos", token: token,
                                            page: repos.count / 100 + 1)
                                        guard !next.isEmpty else { throw LocationError("No more repositories.") }
                                        repos += next
                                    }
                                }
                            }
                        }
                    }
                }
            }
            .task(id: device?.userCode) {
                guard let device, let oauth = GitHubOAuth.configured else { return }
                do {
                    let value = try await oauth.authorize(device) {
                        UIApplication.shared.applicationState == .active
                    }
                    try Task.checkCancellation()
                    try await signIn(value)
                } catch {
                    if Task.isCancelled { return }
                    self.error = error.localizedDescription
                }
                self.device = nil
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .disabled(loading)
            .navigationTitle(selected == nil ? "Add GitHub repository" : "Select branch")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(selected == nil ? "Cancel" : "Back") {
                        if selected == nil { finish(nil, credential) } else { selected = nil }
                    }.disabled(loading)
                }
                if loading { ToolbarItem(placement: .primaryAction) { ProgressView() } }
            }
            .alert("GitHub", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK") { error = nil }
            } message: {
                Text(error ?? "")
            }
        }
    }
}
