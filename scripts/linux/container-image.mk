# Owner-operated preparation only. Agents must not execute this target.
# Keep the complete build recipe here: this file participates in the image hash.
LINUX_TEST_IMAGE = $(shell node scripts/linux/container-image.mts)

.PHONY: setup

setup:
	docker build --platform linux/arm64 -f scripts/linux/container.Dockerfile -t "$(LINUX_TEST_IMAGE)" .
