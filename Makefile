.PHONY: help sync check test apply apply-check

help: ## List targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  %-12s %s\n", $$1, $$2}'

sync: ## Rebuild every derived file (providers, marketplaces, shared blocks)
	node scripts/sync.mjs

test: ## Run the hook, setup, HTTP helper and webhook signature fixture tests
	bash scripts/test-hooks.sh
	bash scripts/test-setup.sh
	python3 -I -B scripts/test-http.py
	python3 -I -B scripts/test-webhook-signature.py

check: ## The gate to run before pushing: drift, validation, hook, setup and helper tests
	node scripts/sync.mjs --check
	node scripts/validate.mjs
	@$(MAKE) --no-print-directory test

apply: ## Render the agent setup of every sibling repository that has a manifest
	node scripts/apply.mjs --all

apply-check: ## Fail if any sibling repository's agent setup has drifted
	node scripts/apply.mjs --all --check
