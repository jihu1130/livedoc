package io.github.jihu1130.livedoc.user.service;

import io.github.jihu1130.livedoc.doc.repository.DocMemberRepository;
import io.github.jihu1130.livedoc.doc.repository.DocumentRepository;
import io.github.jihu1130.livedoc.user.repository.RecentDocRepository;
import io.github.jihu1130.livedoc.user.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

/**
 * 탈퇴. 계정을 지우고, 그 회원이 만든 문서는 휴지통으로 보낸다(30일 뒤 영구 삭제).
 * 다른 사람 문서에 공유 등록된 것과 최근 문서 기록은 지운다. 편집 기록에는 '탈퇴한 회원'으로 남는다.
 * 같은 아이디로 다시 가입해도 새 회원이라 예전 문서·휴지통과 이어지지 않는다.
 */
@Service
public class AccountService {

    private final UserRepository users;
    private final DocumentRepository documents;
    private final DocMemberRepository members;
    private final RecentDocRepository recents;

    public AccountService(UserRepository users, DocumentRepository documents, DocMemberRepository members,
                          RecentDocRepository recents) {
        this.users = users;
        this.documents = documents;
        this.members = members;
        this.recents = recents;
    }

    /** 탈퇴 (비밀번호는 호출하는 쪽에서 확인). 휴지통으로 간 문서 id를 돌려준다 (접속 중인 사람 연결을 끊도록) */
    @Transactional
    public List<String> deleteAccount(Long userId) {
        List<String> trashed = documents.findActiveIdsOwnedBy(userId);
        documents.trashAllOwnedBy(userId, LocalDateTime.now());
        members.deleteAllOfUser(userId);
        recents.deleteAllOfUser(userId);
        users.deleteById(userId);
        return trashed;
    }
}
