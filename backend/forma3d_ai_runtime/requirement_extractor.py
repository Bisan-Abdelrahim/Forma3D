
import re
import math


class RequirementExtractor:

    NUMBER = r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)"

    def __init__(self):

        n = self.NUMBER

        self.body_pattern = re.compile(
            rf"(?:create|make|construct)\s+"
            rf"a\s+(?:centered\s+)?"
            rf"(?:plate|box)\s+measuring\s+"
            rf"({n})\s*[xX×]\s*"
            rf"({n})\s*[xX×]\s*"
            rf"({n})\s*mm",
            re.IGNORECASE
        )

        self.hole_pattern = re.compile(
            rf"(?:then\s+)?drill\s+a\s+"
            rf"vertical\s+through[- ]hole\s+"
            rf"of\s+diameter\s+({n})\s*mm\s+"
            rf"at\s+X\s*=\s*({n})\s*,?\s*"
            rf"Y\s*=\s*({n})",
            re.IGNORECASE
        )

    @staticmethod
    def geometry_requirement(name, path, expected):

        return {
            "name": name,
            "source": "geometry",
            "path": path,
            "expected": expected
        }

    @staticmethod
    def unsupported(message):

        return {
            "status": "unsupported",
            "requirements": [],
            "features": [],
            "ready_for_existing_checker": False,
            "message": message
        }

    def extract(self, prompt):

        if not isinstance(prompt, str):
            raise ValueError("Prompt must be text")

        sentences = [
            sentence.strip()
            for sentence in re.split(
                r"(?<!\d)\.|\.(?!\d)",
                prompt.strip()
            )
            if sentence.strip()
        ]

        if not sentences:

            return self.unsupported(
                "Empty prompt"
            )

        body = self.body_pattern.fullmatch(
            sentences[0]
        )

        if body is None:

            return self.unsupported(
                "Unsupported base geometry description"
            )

        length, width, height = map(
            float, body.groups()
        )

        dimensions = [length, width, height]

        if any(
            not math.isfinite(v) or v <= 0
            for v in dimensions
        ):

            return self.unsupported(
                "Invalid body dimensions"
            )

        volume = length * width * height

        requirements = [
            self.geometry_requirement(
                "Final X dimension",
                "dimensions.x",
                length
            ),
            self.geometry_requirement(
                "Final Y dimension",
                "dimensions.y",
                width
            ),
            self.geometry_requirement(
                "Final Z dimension",
                "dimensions.z",
                height
            ),
            self.geometry_requirement(
                "Single solid",
                "solid_count",
                1
            )
        ]

        features = []

        if len(sentences) > 2:

            return self.unsupported(
                "Multiple additional operations "
                "are not supported yet"
            )

        if len(sentences) == 2:

            hole = self.hole_pattern.fullmatch(
                sentences[1]
            )

            if hole is None:

                return self.unsupported(
                    "Unsupported additional operation"
                )

            diameter, x, y = map(
                float, hole.groups()
            )

            if not all(
                math.isfinite(v)
                for v in [diameter, x, y]
            ) or diameter <= 0:

                return self.unsupported(
                    "Invalid hole parameters"
                )

            radius = diameter / 2

            # The hole must be fully inside
            # the centered rectangular plate.

            if (
                abs(x) + radius >= length / 2
                or abs(y) + radius >= width / 2
            ):

                return self.unsupported(
                    "Hole is not fully inside the plate"
                )

            features.append({
                "type": "cylindrical_through_hole",
                "diameter": diameter,
                "radius": radius,
                "axis": "Z",
                "center": {
                    "x": x,
                    "y": y
                }
            })

            volume -= (
                math.pi * radius**2 * height
            )

        if not math.isfinite(volume):

            return self.unsupported(
                "Invalid calculated volume"
            )

        requirements.append(
            self.geometry_requirement(
                "Final volume",
                "volume",
                volume
            )
        )

        return {
            "status": "extracted",
            "units": "mm",
            "requirements": requirements,
            "features": features,

            "ready_for_existing_checker": (
                len(features) == 0
            ),

            "message": (
                "Feature verification required"
                if features
                else "Requirements extracted"
            )
        }
