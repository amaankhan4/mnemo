from app.core.config import Settings, get_settings
from app.integrations import storage as storage_module
from app.integrations.storage import S3ObjectStorage


def test_s3_storage_uses_configured_endpoint_region_and_credentials(monkeypatch):
    captured: dict = {}

    def fake_client(service_name, **kwargs):
        captured["service_name"] = service_name
        captured.update(kwargs)
        return object()

    monkeypatch.setattr(storage_module.boto3, "client", fake_client)
    S3ObjectStorage()

    settings = get_settings()
    assert captured["service_name"] == "s3"
    assert captured["endpoint_url"] == settings.object_storage_endpoint
    assert captured["aws_access_key_id"] == settings.object_storage_access_key
    assert captured["aws_secret_access_key"] == settings.object_storage_secret_key
    assert captured["region_name"] == settings.object_storage_region


def test_object_storage_region_is_configurable_for_r2_style_providers():
    settings = Settings(_env_file=None, object_storage_region="auto")
    assert settings.object_storage_region == "auto"
