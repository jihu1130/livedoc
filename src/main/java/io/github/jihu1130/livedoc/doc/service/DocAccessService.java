package io.github.jihu1130.livedoc.doc.service;

import io.github.jihu1130.livedoc.doc.domain.DocMember;
import io.github.jihu1130.livedoc.doc.domain.DocRole;
import io.github.jihu1130.livedoc.doc.domain.Document;
import io.github.jihu1130.livedoc.doc.domain.LinkAccess;
import io.github.jihu1130.livedoc.doc.repository.DocMemberRepository;
import io.github.jihu1130.livedoc.doc.repository.DocumentRepository;
import io.github.jihu1130.livedoc.user.domain.User;
import io.github.jihu1130.livedoc.user.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 문서 권한.
 * <p>
 * 한 사람의 권한 = 아래 중 가장 강한 것
 * - 소유자(만든 회원)면 OWNER
 * - 소유자가 등록한 회원이면 등록된 권한 (EDITOR / VIEWER)
 * - 링크 권한: EDIT → EDITOR, VIEW → VIEWER, NONE → 없음
 * <p>
 * 손님이 만든 문서(소유자 없음)는 권한을 바꿀 수 없고 누구나 편집한다.
 */
@Service
public class DocAccessService {

    private final DocumentRepository documents;
    private final DocMemberRepository members;
    private final UserRepository users;

    public DocAccessService(DocumentRepository documents, DocMemberRepository members, UserRepository users) {
        this.documents = documents;
        this.members = members;
        this.users = users;
    }

    /** 이 회원(손님이면 null)의 문서 권한. 문서가 없거나 권한이 없으면 empty */
    @Transactional(readOnly = true)
    public Optional<DocRole> roleOf(String roomId, Long userId) {
        // 휴지통의 문서는 아무도(소유자도) 열 수 없다. 되살리기는 DocLibraryService가 소유자를 직접 확인한다
        return documents.findById(roomId).filter(doc -> !doc.isTrashed()).map(doc -> resolve(doc, userId));
    }

    private DocRole resolve(Document doc, Long userId) {
        DocRole role = switch (doc.getLinkAccess()) {
            case EDIT -> DocRole.EDITOR;
            case VIEW -> DocRole.VIEWER;
            case NONE -> null;
        };
        if (doc.getOwnerId() == null) return DocRole.EDITOR;
        if (userId == null) return role;
        if (userId.equals(doc.getOwnerId())) return DocRole.OWNER;
        DocRole member = members.findByRoomIdAndUserId(doc.getRoomId(), userId).map(DocMember::getRole).orElse(null);
        return DocRole.max(role, member);
    }

    public record Member(String username, String nickname, DocRole role) {}

    public record Sharing(LinkAccess linkAccess, List<Member> members) {}

    /** 공유 설정 (소유자만) */
    @Transactional(readOnly = true)
    public Sharing sharing(String roomId, Long userId) {
        Document doc = ownedDocument(roomId, userId);
        List<DocMember> list = members.findAllByRoomIdOrderByIdAsc(roomId);
        Map<Long, User> byId = users.findAllById(list.stream().map(DocMember::getUserId).toList()).stream()
                .collect(Collectors.toMap(User::getId, Function.identity()));
        return new Sharing(doc.getLinkAccess(), list.stream()
                .filter(m -> byId.containsKey(m.getUserId()))
                .map(m -> {
                    User u = byId.get(m.getUserId());
                    return new Member(u.getUsername(), u.getNickname(), m.getRole());
                }).toList());
    }

    @Transactional
    public void setLinkAccess(String roomId, Long userId, LinkAccess linkAccess) {
        if (linkAccess == null) throw new AccessException(400, "링크 권한을 선택하세요.");
        ownedDocument(roomId, userId).setLinkAccess(linkAccess);
    }

    /** 회원을 편집자·보기 전용으로 등록하거나 권한을 바꾼다 */
    @Transactional
    public Member putMember(String roomId, Long userId, String username, DocRole role) {
        Document doc = ownedDocument(roomId, userId);
        if (role != DocRole.EDITOR && role != DocRole.VIEWER) throw new AccessException(400, "권한을 선택하세요.");
        User target = users.findByUsername(username == null ? "" : username.trim())
                .orElseThrow(() -> new AccessException(400, "없는 아이디입니다."));
        if (target.getId().equals(doc.getOwnerId())) throw new AccessException(400, "소유자는 이미 모든 권한이 있습니다.");
        members.findByRoomIdAndUserId(roomId, target.getId()).ifPresentOrElse(
                m -> m.setRole(role),
                () -> members.save(new DocMember(roomId, target.getId(), role)));
        return new Member(target.getUsername(), target.getNickname(), role);
    }

    @Transactional
    public void removeMember(String roomId, Long userId, String username) {
        ownedDocument(roomId, userId);
        users.findByUsername(username)
                .flatMap(u -> members.findByRoomIdAndUserId(roomId, u.getId()))
                .ifPresent(members::delete);
    }

    /**
     * 소유자가 없는 문서(로그인하지 않고 만든 문서)를 내 문서로 가져온다.
     * 가져와도 링크 권한(기본: 누구나 편집)은 그대로라 다른 사람은 지금처럼 쓸 수 있다.
     */
    @Transactional
    public void claim(String roomId, Long userId) {
        if (userId == null) throw new AccessException(401, "로그인이 필요합니다.");
        Document doc = documents.findById(roomId).filter(d -> !d.isTrashed())
                .orElseThrow(() -> new AccessException(404, "문서를 찾을 수 없습니다."));
        if (doc.getOwnerId() != null || documents.claimIfOwnerless(roomId, userId) == 0) {
            throw new AccessException(409, "이미 소유자가 있는 문서입니다.");
        }
        // 회원으로 등록돼 있었다면 소유자가 됐으니 등록은 지운다
        members.findByRoomIdAndUserId(roomId, userId).ifPresent(members::delete);
    }

    /** 소유권을 다른 회원에게 넘긴다. 나는 편집자로 남는다 */
    @Transactional
    public Member transferOwner(String roomId, Long userId, String username) {
        Document doc = ownedDocument(roomId, userId);
        User target = users.findByUsername(username == null ? "" : username.trim())
                .orElseThrow(() -> new AccessException(400, "없는 아이디입니다."));
        if (target.getId().equals(userId)) throw new AccessException(400, "이미 이 문서의 소유자입니다.");
        members.findByRoomIdAndUserId(roomId, target.getId()).ifPresent(members::delete);
        doc.setOwnerId(target.getId());
        members.findByRoomIdAndUserId(roomId, userId).ifPresentOrElse(
                m -> m.setRole(DocRole.EDITOR),
                () -> members.save(new DocMember(roomId, userId, DocRole.EDITOR)));
        return new Member(target.getUsername(), target.getNickname(), DocRole.OWNER);
    }

    /** 소유자가 없는 문서인지 (문서 화면의 '내 문서로 가져오기' 안내용) */
    @Transactional(readOnly = true)
    public boolean isOwnerless(String roomId) {
        return documents.findById(roomId).map(d -> d.getOwnerId() == null).orElse(false);
    }

    private Document ownedDocument(String roomId, Long userId) {
        Document doc = documents.findById(roomId).filter(d -> !d.isTrashed())
                .orElseThrow(() -> new AccessException(404, "문서를 찾을 수 없습니다."));
        if (userId == null) throw new AccessException(401, "로그인이 필요합니다.");
        if (!userId.equals(doc.getOwnerId())) throw new AccessException(403, "문서 소유자만 공유 설정을 바꿀 수 있습니다.");
        return doc;
    }

    /** 사용자에게 보여줄 메시지와 HTTP 상태 코드를 담은 예외 */
    public static class AccessException extends RuntimeException {
        private final int status;

        public AccessException(int status, String message) {
            super(message);
            this.status = status;
        }

        public int getStatus() {
            return status;
        }
    }
}
