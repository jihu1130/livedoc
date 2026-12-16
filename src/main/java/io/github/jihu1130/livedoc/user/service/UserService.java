package io.github.jihu1130.livedoc.user.service;

import io.github.jihu1130.livedoc.user.domain.User;
import io.github.jihu1130.livedoc.user.repository.UserRepository;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;
import java.util.regex.Pattern;

@Service
public class UserService {

    /** 아이디: 영문·숫자 3~20자 */
    private static final Pattern USERNAME = Pattern.compile("[A-Za-z0-9]{3,20}");
    /** 비밀번호: 영문·숫자·특수문자(공백·한글 제외) 8자 이상. BCrypt는 72바이트까지만 쓰므로 최대 72자 */
    private static final Pattern PASSWORD = Pattern.compile("[\\x21-\\x7E]{8,72}");
    private static final int NICKNAME_MAX = 20;

    private final UserRepository repository;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
    /** 없는 아이디로 로그인할 때 비교할 해시 (아무 비밀번호와도 맞지 않음) */
    private final String DUMMY_HASH = encoder.encode("livedoc-no-such-user-" + java.util.UUID.randomUUID());

    public UserService(UserRepository repository) {
        this.repository = repository;
    }

    /** 회원가입. 별명을 비우면 아이디를 별명으로 쓴다. 문제가 있으면 사용자에게 보여줄 메시지로 예외 */
    @Transactional
    public User signup(String username, String nickname, String password) {
        username = username == null ? "" : username.trim();
        nickname = nickname == null ? "" : nickname.trim();
        if (!USERNAME.matcher(username).matches()) {
            throw new AuthException("아이디는 영문·숫자 3~20자로 입력하세요.");
        }
        if (password == null || !PASSWORD.matcher(password).matches()) {
            throw new AuthException("비밀번호는 영문·숫자·특수문자로 8자 이상 입력하세요.");
        }
        if (nickname.length() > NICKNAME_MAX) {
            throw new AuthException("별명은 20자 이하로 입력하세요.");
        }
        // 대소문자만 다른 아이디(Alice / alice)는 같은 아이디로 본다 (다른 사람인 척하기 어렵게)
        if (repository.existsByUsernameIgnoreCase(username)) {
            throw new AuthException("이미 사용 중인 아이디입니다.");
        }
        if (nickname.isEmpty()) nickname = username;
        return repository.saveAndFlush(new User(username, nickname, encoder.encode(password)));
    }

    @Transactional(readOnly = true)
    public User login(String username, String password) {
        Optional<User> user = repository.findByUsername(username == null ? "" : username.trim());
        // 없는 아이디도 같은 시간이 걸리도록 비교한다 (응답 시간으로 가입된 아이디를 알아내지 못하게)
        String hash = user.map(User::getPasswordHash).orElse(DUMMY_HASH);
        boolean ok = encoder.matches(password == null ? "" : password, hash);
        return user.filter(u -> ok && password != null)
                .orElseThrow(() -> new AuthException("아이디 또는 비밀번호가 틀렸습니다."));
    }

    /** 비밀번호가 맞는지 (계정 설정에서 지금 비밀번호 확인) */
    @Transactional(readOnly = true)
    public boolean passwordMatches(Long userId, String password) {
        return findById(userId).filter(u -> password != null && encoder.matches(password, u.getPasswordHash())).isPresent();
    }

    /** 비밀번호 바꾸기 (지금 비밀번호는 호출하는 쪽에서 확인) */
    @Transactional
    public void changePassword(Long userId, String current, String next) {
        if (next == null || !PASSWORD.matcher(next).matches()) {
            throw new AuthException("새 비밀번호는 영문·숫자·특수문자로 8자 이상 입력하세요.");
        }
        if (next.equals(current)) throw new AuthException("지금 비밀번호와 다른 비밀번호를 입력하세요.");
        User user = repository.findById(userId).orElseThrow(() -> new AuthException("로그인이 필요합니다."));
        user.setPasswordHash(encoder.encode(next));
    }

    @Transactional(readOnly = true)
    public Optional<User> findById(Long id) {
        return id == null ? Optional.empty() : repository.findById(id);
    }

    /** 사용자에게 그대로 보여줄 수 있는 메시지를 담은 예외 */
    public static class AuthException extends RuntimeException {
        public AuthException(String message) {
            super(message);
        }
    }
}
