import CryptoKit
import Foundation

extension GitHub {
    struct Document: Decodable {
        let path: [String]
        let version, content: String
    }
    struct Patch: Codable {
        let filename, status: String
        let patch: String?
    }
    struct Attribution: Codable {
        struct Commit: Codable {
            struct Author: Codable { let name: String? }
            let author: Author?
            let oid, messageHeadline: String
        }
        let startingLine, endingLine: Int
        let commit: Commit
    }
    private struct Tree: Decodable {
        struct Node: Decodable { let mode, path: String }
        let tree: [Node]
        let truncated: Bool
    }
    private struct Pull: Decodable {
        struct Ref: Decodable { let sha, ref: String }
        let state: String
        let base, head: Ref
    }

    // No endpoint, GraphQL document, repository name or token comes from the WebView.
    private static func graph<T: Decodable>(_ type: T.Type, token: String, query: String, variables: [String: Any])
        async throws -> T
    {
        var operation = makeRequest("graphql", token: token, path: [], ref: nil)
        operation.httpMethod = "POST"
        operation.httpBody = try JSONSerialization.data(withJSONObject: ["query": query, "variables": variables])
        operation.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let data = try await send(operation)
        guard let reply = try? JSONDecoder().decode(type, from: data) else {
            throw LocationError(
                "GitHub couldn't confirm the operation. Refresh and check branch history and permissions before retrying."
            )
        }
        return reply
    }

    static func work(_ root: Location, branch: String, token: String, path: [String], request: Request) async throws
        -> Reply
    {
        let repo = "repos/\(root.name)"
        if request.action == .changes {
            struct Detail: Decodable { let files: [Patch] }
            guard let sha = request.version, sha.count == 40, sha.allSatisfy(\.isHexDigit) else {
                throw LocationError("Choose a commit.")
            }
            let detail = try await api(Detail.self, "\(repo)/commits", token: token, path: [sha], page: 1)
            return Reply(truncated: detail.files.count == 100, changes: detail.files)
        }
        if request.action == .tree {
            let revision: String
            if let version = request.version { revision = version }
            else { revision = try await api(Branch.self, "\(repo)/branches", token: token, path: [branch]).commit.sha }
            let tree = try await api(
                Tree.self, "\(repo)/git/trees", token: token, path: [revision],
                query: [URLQueryItem(name: "recursive", value: "1")])
            let files = tree.tree.filter { item in
                ["100644", "100755"].contains(item.mode) && isDocument(item.path)
                    && !item.path.split(separator: "/").contains { $0.hasPrefix(".") }
            }
            return Reply(
                entries: files.prefix(10000).map { Entry(name: $0.path) }, version: revision,
                truncated: tree.truncated || files.count > 10000)
        }
        guard !token.isEmpty else { throw LocationError("Sign in to GitHub first.") }
        if request.action == .blame {
            struct Response: Decodable {
                struct Result: Decodable {
                    struct Repository: Decodable {
                        struct Commit: Decodable {
                            struct Blame: Decodable { let ranges: [Attribution] }
                            let oid: String
                            let blame: Blame
                        }
                        let object: Commit
                    }
                    let repository: Repository
                }
                let data: Result
            }
            let slug = root.name.split(separator: "/")
            guard slug.count == 2 else { throw LocationError("Reconnect the repository.") }
            let reply = try await graph(
                Response.self, token: token,
                query: """
                    query($owner:String!, $name:String!, $ref:String!, $path:String!) {
                      repository(owner:$owner, name:$name) { object(expression:$ref) { ... on Commit {
                        oid blame(path:$path) { ranges { startingLine endingLine commit { oid messageHeadline author { name } } } }
                      } } }
                    }
                    """,
                variables: [
                    "owner": String(slug[0]), "name": String(slug[1]), "ref": "refs/heads/\(branch)",
                    "path": path.joined(separator: "/"),
                ])
            let commit = reply.data.repository.object
            let snapshot = Request(
                action: .snapshot, id: root.id, path: path, version: commit.oid,
                content: nil, message: nil, latestOnly: nil)
            var result = try await access(root, path: path, request: snapshot)
            result.ranges = commit.blame.ranges
            return result
        }
        if request.action == .merge {
            guard let number = request.pull, number > 0 else { throw LocationError("Choose a pull request.") }
            let endpoint = "\(repo)/pulls/\(number)"
            let pull = try await api(Pull.self, endpoint, token: token)
            guard pull.state == "open", pull.base.ref == branch, pull.base.sha == request.base,
                pull.head.sha == request.version
            else { throw LocationError("The pull request changed. Refresh the review.") }
            struct Result: Decodable { let merged: Bool }
            let result = try await api(Result.self, "\(endpoint)/merge", token: token, body: ["sha": pull.head.sha])
            guard result.merged else { throw LocationError("GitHub couldn't merge this pull request.") }
            return Reply()
        }
        guard request.action == .publish, let documents = request.documents, (2...32).contains(documents.count),
            let message = request.message?.trimmingCharacters(in: .whitespacesAndNewlines),
            !message.isEmpty, message.count <= 240
        else { throw LocationError("Select 2–32 files and enter a commit message.") }
        let tip = try await api(Branch.self, "\(repo)/branches", token: token, path: [branch])
        var versions: [String: String] = [:]
        var additions: [[String: String]] = []
        for document in documents {
            let save = Request(
                action: .save, id: root.id, path: document.path, version: document.version,
                content: document.content, message: message, latestOnly: nil)
            let components = try save.validatedPath()
            let file = components.joined(separator: "/")
            struct Blob: Decodable { let sha, type: String }
            let before = try await api(
                Blob.self, "\(repo)/contents", token: token, path: components, ref: tip.commit.sha)
            guard versions[file] == nil, before.type == "file", before.sha == document.version else {
                throw LocationError("\(file) changed. Pull the latest version and review your edits.")
            }
            let data = Data(document.content.utf8)
            additions.append(["path": file, "contents": data.base64EncodedString()])
            // GitHub Contents expects the Git blob ID, not the new commit ID.
            let blob = Data("blob \(data.count)\0".utf8) + data
            versions[file] = Insecure.SHA1.hash(data: blob).map { String(format: "%02x", $0) }.joined()
        }
        struct Response: Decodable {
            struct Result: Decodable {
                struct Created: Decodable { let commit: Branch.Tip }
                let createCommitOnBranch: Created
            }
            let data: Result
        }
        let input: [String: Any] = [
            "branch": ["repositoryNameWithOwner": root.name, "branchName": branch],
            "expectedHeadOid": tip.commit.sha, "message": ["headline": message],
            "fileChanges": ["additions": additions],
        ]
        _ = try await graph(
            Response.self, token: token,
            query: """
                mutation($input:CreateCommitOnBranchInput!) { createCommitOnBranch(input:$input) { commit { sha: oid } } }
                """, variables: ["input": input])
        return Reply(versions: versions)
    }
}
