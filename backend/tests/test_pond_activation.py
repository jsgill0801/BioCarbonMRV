import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.api.endpoints import (
    get_available_farm_ponds,
    get_farm_ponds,
    update_farm_pond_activation,
)
from app.db.database import Base
from app.models.models import Farm, Pond, SensorReading
from app.schemas.schemas import PondActivationUpdateSchema


class TestPondActivation(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=self.engine)
        self.session = sessionmaker(bind=self.engine, autoflush=False)()
        self.session.add(
            Farm(
                farm_id="F1",
                name="Test Farm",
                location="Test",
                latitude=23.0,
                longitude=72.0,
                area=3.0,
                number_of_ponds=2,
                species="Chlorella vulgaris",
            )
        )
        self._add_pond("P01", is_active=True, has_location=True, has_history=True)
        self._add_pond("P02", is_active=False, has_location=True, has_history=True)
        self._add_pond("P03", is_active=False, has_location=False, has_history=True)
        self._add_pond("P04", is_active=False, has_location=True, has_history=False)
        self.session.commit()

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def _add_pond(self, pond_id, is_active, has_location, has_history):
        pond = Pond(
            pond_id=pond_id,
            farm_id="F1",
            name=f"Water body {pond_id}",
            area=1.0,
            depth=0.35,
            species="Chlorella vulgaris",
            status="HEALTHY",
            is_active=is_active,
            baseline_biomass=1.0,
            current_biomass=2.0,
            latitude=23.0 if has_location else None,
            longitude=72.0 if has_location else None,
        )
        self.session.add(pond)
        if has_history:
            self.session.add(
                SensorReading(
                    pond_id=pond_id,
                    temperature=28.0,
                    ph=8.2,
                    dissolved_oxygen=7.0,
                    turbidity=55.0,
                    co2_concentration=450.0,
                    light_intensity=200.0,
                    biomass_density=2.0,
                    water_level=0.35,
                )
            )

    def test_available_list_requires_location_and_sensor_history(self):
        available = get_available_farm_ponds("F1", self.session)
        self.assertEqual([pond.pond_id for pond in available], ["P01", "P02"])

    def test_activation_persists_and_active_listing_tracks_selection(self):
        activated = update_farm_pond_activation(
            "F1",
            "P02",
            PondActivationUpdateSchema(is_active=True),
            self.session,
        )

        self.assertTrue(activated.is_active)
        self.assertEqual([pond.pond_id for pond in get_farm_ponds("F1", self.session)], ["P01", "P02"])
        self.assertEqual(self.session.get(Farm, "F1").number_of_ponds, 2)

        update_farm_pond_activation(
            "F1",
            "P02",
            PondActivationUpdateSchema(is_active=False),
            self.session,
        )
        self.session.expire_all()
        self.assertFalse(self.session.get(Pond, "P02").is_active)
        self.assertEqual([pond.pond_id for pond in get_farm_ponds("F1", self.session)], ["P01"])

    def test_ineligible_body_cannot_be_activated(self):
        for pond_id in ("P03", "P04"):
            with self.subTest(pond_id=pond_id):
                with self.assertRaises(HTTPException) as raised:
                    update_farm_pond_activation(
                        "F1",
                        pond_id,
                        PondActivationUpdateSchema(is_active=True),
                        self.session,
                    )
                self.assertEqual(raised.exception.status_code, 409)

    def test_last_active_body_cannot_be_removed(self):
        with self.assertRaises(HTTPException) as raised:
            update_farm_pond_activation(
                "F1",
                "P01",
                PondActivationUpdateSchema(is_active=False),
                self.session,
            )

        self.assertEqual(raised.exception.status_code, 409)
        self.assertTrue(self.session.get(Pond, "P01").is_active)


if __name__ == "__main__":
    unittest.main()
