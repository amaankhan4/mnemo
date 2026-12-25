import pytest
from pydantic import ValidationError

from app.core.config import Settings


def make_settings(**overrides) -> Settings:
    # _env_file=None keeps a developer's local backend/.env out of these assertions.
    return Settings(_env_file=None, **overrides)


def test_production_settings_accept_a_long_random_secret():
    secret = "a" * 32
    settings = make_settings(app_env="production", secret_key=secret)
    assert settings.secret_key == secret


def test_production_settings_reject_the_development_secret():
    with pytest.raises(ValidationError, match="SECRET_KEY"):
        make_settings(app_env="production", secret_key="dev-secret-change-me")


def test_production_settings_reject_a_short_secret():
    with pytest.raises(ValidationError, match="SECRET_KEY"):
        make_settings(app_env="production", secret_key="x" * 31)


def test_production_secret_check_ignores_case_and_whitespace():
    with pytest.raises(ValidationError, match="SECRET_KEY"):
        make_settings(app_env=" Production ", secret_key="dev-secret-change-me")


def test_development_settings_allow_the_development_secret():
    settings = make_settings(app_env="development", secret_key="dev-secret-change-me")
    assert settings.secret_key == "dev-secret-change-me"
