package io.github.jihu1130.livedoc;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling // 쓰지 않는 이미지 정리 (ImageCleanupService)
public class LivedocApplication {

	public static void main(String[] args) {
		SpringApplication.run(LivedocApplication.class, args);
	}

}
